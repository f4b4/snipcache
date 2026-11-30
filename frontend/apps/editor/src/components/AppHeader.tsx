import { useAuth } from "@snipcache/auth";
import { Button } from "./Button";

interface AppHeaderProps {
  /** `owner/repository` from /api/config, once loaded. */
  repository: string | undefined;
  branch: string | undefined;
  treeOpen: boolean;
  onToggleTree: () => void;
}

/** Top bar of the signed-in editor: the content repository and the session. */
export function AppHeader({ repository, branch, treeOpen, onToggleTree }: AppHeaderProps) {
  const { user, logout } = useAuth();
  return (
    <header className="flex min-w-0 items-center gap-2 border-b border-border px-2 py-2 sm:gap-3 sm:px-4">
      <Button
        variant="ghost"
        className="shrink-0 md:hidden"
        aria-label={treeOpen ? "Close file tree" : "Open file tree"}
        aria-controls="file-tree"
        aria-expanded={treeOpen}
        onClick={onToggleTree}
      >
        <span aria-hidden="true">☰</span>
      </Button>
      <span className="shrink-0 font-semibold">
        <span className="hidden sm:inline">SnipCache </span>Editor
      </span>
      {repository && (
        <a
          href={`https://github.com/${repository}`}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 truncate text-sm text-content-muted hover:text-content"
        >
          {repository}
          {branch && ` · ${branch}`}
        </a>
      )}
      <span className="flex-1" />
      {user && <span className="hidden text-sm text-content-muted sm:inline">{user.name}</span>}
      <Button variant="ghost" className="shrink-0" onClick={() => logout()}>
        Sign out
      </Button>
    </header>
  );
}
