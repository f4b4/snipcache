import { useCallback, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { useGetConfig, useGetTree } from "../api/generated/editor";
import { errorStatus } from "../api/mutator";
import { AppHeader } from "../components/AppHeader";
import { Button } from "../components/Button";
import { NewFileDialog } from "../features/create/NewFileDialog";
import { NewFolderDialog } from "../features/create/NewFolderDialog";
import { DeleteDialog } from "../features/delete/DeleteDialog";
import type { ExistingPaths } from "../features/create/validation";
import { EditorPane } from "../features/editor/EditorPane";
import { ancestorFolders, buildTree } from "../features/tree/buildTree";
import { TreeView } from "../features/tree/TreeView";
import { editRoute, parentPath, pathFromRoute } from "../lib/paths";

/**
 * The signed-in editor at `/` and `/edit/<path>`: the folder tree on the left,
 * the open file on the right. The route is the single source of the open file,
 * so deep links from the site and the browser history just work.
 */
export function EditorPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const openFile = pathFromRoute(location.pathname);

  const config = useGetConfig();
  const tree = useGetTree();
  const nodes = tree.data?.nodes;
  const items = useMemo(() => buildTree(nodes ?? []), [nodes]);
  const existing: ExistingPaths = useMemo(() => new Map(nodes?.map((n) => [n.path, n.type])), [nodes]);

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selectedFolder, setSelectedFolder] = useState<string>();
  const [dialog, setDialog] = useState<"file" | "folder">();
  const [deleteTarget, setDeleteTarget] = useState<{ path: string; type: "file" | "dir" }>();
  const [dirtyFile, setDirtyFile] = useState<{ path: string; dirty: boolean }>();
  const [treeOpen, setTreeOpen] = useState(false);
  const setDirtyState = useCallback((path: string, dirty: boolean) => {
    setDirtyFile((previous) => previous?.path === path && previous.dirty === dirty ? previous : { path, dirty });
  }, []);

  // Reveal each newly opened file in the tree (adjusted during render).
  const [revealed, setRevealed] = useState<string>();
  if (openFile !== revealed) {
    setRevealed(openFile);
    setSelectedFolder(undefined);
    if (openFile) expand(ancestorFolders(openFile));
  }

  function expand(paths: string[]) {
    setExpanded((prev) => (paths.every((p) => prev.has(p)) ? prev : new Set([...prev, ...paths])));
  }

  function toggleFolder(path: string) {
    setSelectedFolder(path);
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }

  function created(path: string) {
    setDialog(undefined);
    setTreeOpen(false);
    expand(ancestorFolders(path));
    navigate(editRoute(path));
  }

  if (errorStatus(config.error) === 403 || errorStatus(tree.error) === 403) {
    return <Navigate to="/unauthorized" replace />;
  }

  // New items go into the clicked folder, else next to the open file.
  const targetFolder = selectedFolder ?? (openFile ? parentPath(openFile) : "");
  const selectedPath = selectedFolder ?? openFile;
  const selectedNode = nodes?.find((node) => node.path === selectedPath);
  const deletionBlocked = !!selectedNode && !!openFile && dirtyFile?.path === openFile && dirtyFile.dirty &&
    (selectedNode.path === openFile || (selectedNode.type === "dir" && openFile.startsWith(selectedNode.path + "/")));

  return (
    <div
      className="flex h-full flex-col"
      onKeyDown={(event) => {
        if (event.key === "Escape" && treeOpen && !dialog && !deleteTarget) setTreeOpen(false);
      }}
    >
      <AppHeader
        repository={config.data?.repository}
        branch={config.data?.branch}
        treeOpen={treeOpen}
        onToggleTree={() => setTreeOpen((open) => !open)}
      />
      <div className="relative flex min-h-0 flex-1">
        {treeOpen && (
          <button
            type="button"
            aria-label="Close file tree"
            className="absolute inset-0 z-10 bg-black/40 md:hidden"
            onClick={() => setTreeOpen(false)}
          />
        )}
        <aside
          id="file-tree"
          inert={!!deleteTarget}
          className={`${treeOpen ? "flex" : "hidden"} absolute inset-y-0 left-0 z-20 w-72 max-w-full shrink-0 flex-col border-r border-border bg-surface-raised md:static md:flex`}
        >
          <div className="flex gap-2 border-b border-border p-2">
            <Button onClick={() => setDialog("file")} disabled={!nodes}>
              New file
            </Button>
            <Button onClick={() => setDialog("folder")} disabled={!nodes}>
              New folder
            </Button>
            <Button
              onClick={() => { if (selectedNode) setDeleteTarget({ path: selectedNode.path, type: selectedNode.type }); }}
              disabled={!selectedNode || deletionBlocked}
              title={deletionBlocked ? "Save or discard the open file's changes first." : "Delete selected item"}
            >
              Delete
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto py-1">
            {tree.isPending ? (
              <p className="p-3 text-sm text-content-muted">Loading…</p>
            ) : tree.isError ? (
              <div className="flex flex-col items-start gap-2 p-3 text-sm">
                <p role="alert" className="text-danger">
                  {tree.error instanceof Error ? tree.error.message : "The tree could not be loaded."}
                </p>
                <Button onClick={() => void tree.refetch()}>Retry</Button>
              </div>
            ) : (
              <TreeView
                items={items}
                selected={selectedFolder ?? openFile}
                openFile={openFile}
                expanded={expanded}
                onFolderClick={toggleFolder}
                onFileClick={(path) => {
                  setSelectedFolder(undefined);
                  setTreeOpen(false);
                  navigate(editRoute(path));
                }}
              />
            )}
          </div>
        </aside>
        <main className="min-w-0 flex-1" inert={!!deleteTarget}>
          {openFile ? (
            <EditorPane key={openFile} path={openFile} siteBaseUrl={config.data?.siteBaseUrl}
              onDirtyChange={setDirtyState} />
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-sm text-content-muted">
              Open a file from the tree, or create a new one.
            </div>
          )}
        </main>
      </div>

      {dialog === "file" && (
        <NewFileDialog folder={targetFolder} existing={existing} onClose={() => setDialog(undefined)} onCreated={created} />
      )}
      {dialog === "folder" && (
        <NewFolderDialog folder={targetFolder} existing={existing} onClose={() => setDialog(undefined)} onCreated={created} />
      )}
      {deleteTarget && (
        <DeleteDialog path={deleteTarget.path} type={deleteTarget.type} onClose={() => setDeleteTarget(undefined)}
          onDeleted={() => {
            if (openFile === deleteTarget.path || (deleteTarget.type === "dir" && openFile?.startsWith(deleteTarget.path + "/"))) {
              navigate("/", { replace: true });
            }
            setSelectedFolder(undefined);
            setDeleteTarget(undefined);
          }} />
      )}
    </div>
  );

}
