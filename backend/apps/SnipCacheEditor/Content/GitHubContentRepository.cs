using System.Net;
using System.Text;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Octokit;

namespace SnipCacheEditor;

/// <summary>
/// <see cref="IContentRepository"/> over the GitHub REST API (Octokit.net). Saves use the
/// Contents API; deletes rebuild Git trees and update the branch without forcing. Each
/// write creates one commit with the user as author and SnipCache as committer. The tree
/// is cached for 30 seconds and dropped after every write attempt.
/// </summary>
public sealed class GitHubContentRepository(
    IGitHubClient client,
    IOptions<GitHubOptions> options,
    IMemoryCache cache,
    ILogger<GitHubContentRepository> logger) : IContentRepository
{
    private static readonly TimeSpan TreeCacheDuration = TimeSpan.FromSeconds(30);
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    private readonly GitHubOptions github = options.Value;
    private readonly object treeCacheKey = new();

    public async Task<IReadOnlyList<TreeNode>> GetTreeAsync(CancellationToken ct)
    {
        var tree = await cache.GetOrCreateAsync(treeCacheKey, async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TreeCacheDuration;
            return await LoadTreeAsync();
        });
        return tree!;
    }

    private async Task<IReadOnlyList<TreeNode>> LoadTreeAsync()
    {
        var response = await Call(() => client.Git.Tree.GetRecursive(github.Owner, github.Repository, github.Branch));
        if (response.Truncated)
            logger.LogWarning("The tree of {Repository} is truncated by GitHub; some files are not listed", github.FullName);

        return response.Tree
            .Where(item => ContentPath.IsVisible(item.Path))
            .Select(item => item.Type.Value switch
            {
                TreeType.Blob => new TreeNode(item.Path, NodeType.File, item.Size),
                TreeType.Tree => new TreeNode(item.Path, NodeType.Dir, null),
                _ => null, // submodules
            })
            .OfType<TreeNode>()
            .OrderBy(node => node.Path, StringComparer.Ordinal)
            .ToList();
    }

    public async Task<ContentFile?> GetFileAsync(string path, CancellationToken ct)
    {
        IReadOnlyList<RepositoryContent> items;
        try
        {
            items = await Call(() => client.Repository.Content.GetAllContentsByRef(
                github.Owner, github.Repository, path, github.Branch));
        }
        catch (ContentBackendException ex) when (ex.InnerException is NotFoundException)
        {
            return null;
        }

        // A folder returns its children; a file returns exactly itself.
        if (items is not [var item] || item.Type.Value != ContentType.File || item.Path != path)
            return null;

        if (item.Size > ContentLimits.MaxFileBytes)
            throw new ContentTooLargeException(path, item.Size);

        string content;
        try
        {
            content = StrictUtf8.GetString(Convert.FromBase64String(item.EncodedContent ?? string.Empty));
        }
        catch (Exception ex) when (ex is DecoderFallbackException or FormatException)
        {
            throw new UnsupportedContentException(path);
        }
        return new ContentFile(path, item.Sha, content);
    }

    public async Task<SaveResult> PutFileAsync(
        string path, string content, string? sha, string message, CommitIdentity author, CancellationToken ct)
    {
        var now = DateTimeOffset.UtcNow;
        var commitAuthor = new Committer(author.Name, author.Email, now);
        var committer = new Committer(github.CommitterName, github.CommitterEmail, now);

        try
        {
            // Octokit's branch-taking constructors reject empty content; setting Branch
            // separately allows the Contents API to receive an empty Base64 string.
            var changes = sha is null
                ? await Call(() => client.Repository.Content.CreateFile(
                    github.Owner, github.Repository, path,
                    new CreateFileRequest(message, content) { Branch = github.Branch, Author = commitAuthor, Committer = committer }))
                : await Call(() => client.Repository.Content.UpdateFile(
                    github.Owner, github.Repository, path,
                    new UpdateFileRequest(message, content, sha) { Branch = github.Branch, Author = commitAuthor, Committer = committer }));

            logger.LogInformation("Committed {Path} to {Repository} as {Commit} by {Author}",
                path, github.FullName, changes.Commit.Sha, author.Name);
            return new SaveResult(path, changes.Content.Sha, changes.Commit.Sha,
                github.CommitUrl(changes.Commit.Sha), Created: sha is null);
        }
        catch (ContentBackendException ex) when (IsConflict(ex.InnerException))
        {
            throw new ContentConflictException(sha is null
                ? $"{path} already exists."
                : $"{path} changed on GitHub since it was opened.", ex.InnerException);
        }
        finally
        {
            cache.Remove(treeCacheKey);
        }
    }

    public async Task<string> GetDeletionShaAsync(string path, NodeType type, CancellationToken ct)
    {
        var tree = await Call(() => client.Git.Tree.GetRecursive(github.Owner, github.Repository, github.Branch));
        return DeletionEntry(tree, path, type).Sha;
    }

    public async Task DeleteAsync(string path, NodeType type, string sha, CommitIdentity author, CancellationToken ct)
    {
        try
        {
            var reference = await Call(() => client.Git.Reference.Get(github.Owner, github.Repository, $"heads/{github.Branch}"));
            var parent = await Call(() => client.Git.Commit.Get(github.Owner, github.Repository, reference.Object.Sha));
            var tree = await Call(() => client.Git.Tree.GetRecursive(github.Owner, github.Repository, parent.Tree.Sha));
            var target = DeletionEntry(tree, path, type);
            if (target.Sha != sha)
                throw new ContentConflictException($"{path} changed on GitHub since deletion was requested.");

            // Rebuild only the target's ancestor trees, retaining every other entry by SHA.
            var parts = path.Split('/');
            string? childSha = null;
            for (var depth = parts.Length - 1; depth >= 0; depth--)
            {
                var folder = string.Join('/', parts.Take(depth));
                var prefix = folder.Length == 0 ? "" : folder + "/";
                var childPath = prefix + parts[depth];
                var newTree = new NewTree();
                foreach (var item in tree.Tree.Where(item =>
                    item.Path.StartsWith(prefix, StringComparison.Ordinal)
                    && !item.Path[prefix.Length..].Contains('/')))
                {
                    if (item.Path == childPath && childSha is null) continue;
                    newTree.Tree.Add(new NewTreeItem
                    {
                        Path = item.Path[prefix.Length..],
                        Mode = item.Mode,
                        Type = item.Type.Value,
                        Sha = item.Path == childPath ? childSha : item.Sha,
                    });
                }
                if (newTree.Tree.Count == 0 && depth > 0)
                    childSha = null;
                else
                    childSha = (await Call(() => client.Git.Tree.Create(github.Owner, github.Repository, newTree))).Sha;
            }

            var now = DateTimeOffset.UtcNow;
            var commit = new NewCommit($"Delete {(type == NodeType.Dir ? "folder " : "")}{path}", childSha!, parent.Sha)
            {
                Author = new Committer(author.Name, author.Email, now),
                Committer = new Committer(github.CommitterName, github.CommitterEmail, now),
            };
            var created = await Call(() => client.Git.Commit.Create(github.Owner, github.Repository, commit));
            await Call(() => client.Git.Reference.Update(github.Owner, github.Repository,
                $"heads/{github.Branch}", new ReferenceUpdate(created.Sha, false)));
            logger.LogInformation("Deleted {Path} from {Repository} as {Commit} by {Author}",
                path, github.FullName, created.Sha, author.Name);
        }
        catch (ContentBackendException ex) when (IsConflict(ex.InnerException))
        {
            throw new ContentConflictException($"{path} or the branch changed on GitHub; refresh and try again.", ex.InnerException);
        }
        finally
        {
            cache.Remove(treeCacheKey);
        }
    }

    private static TreeItem DeletionEntry(Octokit.TreeResponse tree, string path, NodeType type)
    {
        if (tree.Truncated)
            throw new ContentConflictException("The repository tree is too large to safely delete this item.");
        var entry = tree.Tree.FirstOrDefault(item => item.Path == path);
        if (entry is null || entry.Type.Value != (type == NodeType.Dir ? TreeType.Tree : TreeType.Blob))
            throw new ContentConflictException($"{path} no longer exists as the selected type.");
        if (type == NodeType.Dir && tree.Tree.Any(item =>
            item.Path.StartsWith(path + "/", StringComparison.Ordinal)
            && (!ContentPath.IsVisible(item.Path) || item.Type.Value == TreeType.Commit)))
            throw new ContentConflictException($"{path} contains hidden files or submodules and cannot be deleted in the editor.");
        return entry;
    }
    private static bool IsConflict(Exception? ex) =>
        ex is ApiValidationException or NotFoundException
        || ex is ApiException { StatusCode: HttpStatusCode.Conflict };

    // Wraps every Octokit failure into a ContentBackendException with a message fit for the
    // editor; callers that expect a specific status inspect InnerException.
    private static async Task<T> Call<T>(Func<Task<T>> request)
    {
        try
        {
            return await request();
        }
        catch (AuthorizationException ex)
        {
            throw new ContentBackendException(
                "GitHub rejected the access token (401). It may have expired; renew GitHub:Token.", ex);
        }
        catch (RateLimitExceededException ex)
        {
            throw new ContentBackendException($"GitHub rate limit exceeded; it resets at {ex.Reset:u}.", ex);
        }
        catch (ApiException ex)
        {
            throw new ContentBackendException($"GitHub request failed ({(int)ex.StatusCode}): {ex.Message}", ex);
        }
    }
}
