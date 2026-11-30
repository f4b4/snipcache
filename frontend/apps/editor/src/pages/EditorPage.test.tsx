import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDeleteSnapshot, useGetConfig, useGetTree } from "../api/generated/editor";
import { ApiError } from "../api/mutator";
import { renderAt } from "../test/render";
import { EditorPage } from "./EditorPage";

const deleteItem = vi.fn();
vi.mock("../api/generated/editor", () => ({
  useGetConfig: vi.fn(),
  useGetTree: vi.fn(),
  useSaveFile: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateFolder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  getGetTreeQueryKey: () => ["/api/tree"],
  getDeleteSnapshot: vi.fn(),
  useDeleteItem: () => ({ mutateAsync: deleteItem, isPending: false }),
}));

// The pane has its own tests; here it only shows which file is open.
vi.mock("../features/editor/EditorPane", () => ({
  EditorPane: ({ path, onDirtyChange }: { path: string; onDirtyChange: (path: string, dirty: boolean) => void }) => (
    <><p>editing {path}</p><button onClick={() => onDirtyChange(path, true)}>Make dirty</button></>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getDeleteSnapshot).mockResolvedValue({ sha: "snapshot" });
  deleteItem.mockResolvedValue(undefined);
  vi.mocked(useGetConfig).mockReturnValue({
    data: { siteBaseUrl: "https://owner.github.io/content", repository: "owner/content", branch: "main" },
    error: null,
  } as unknown as ReturnType<typeof useGetConfig>);
  vi.mocked(useGetTree).mockReturnValue({
    data: {
      nodes: [
        { path: "KI-Chats", type: "dir", size: null },
        { path: "KI-Chats/Codeblöcke in Markdown.md", type: "file", size: 10 },
        { path: "README.md", type: "file", size: 7 },
        { path: "SQL", type: "dir", size: null },
        { path: "SQL/Postgres", type: "dir", size: null },
        { path: "SQL/Postgres/vacuum.sql", type: "file", size: 3 },
      ],
    },
    isPending: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useGetTree>);
});

describe("EditorPage", () => {
  it("renders the tree from the flat list, collapsed, with a hint instead of an editor", () => {
    renderAt(<EditorPage />, "/");

    expect(screen.getByRole("button", { name: /KI-Chats/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /SQL/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "README.md" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "vacuum.sql" })).not.toBeInTheDocument();
    expect(screen.getByText(/open a file from the tree/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "owner/content · main" })).toBeInTheDocument();
  });

  it("expands and collapses folders, and opens a file on click", async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<EditorPage />, "/");

    await user.click(screen.getByRole("button", { name: /SQL/ }));
    await user.click(screen.getByRole("button", { name: /Postgres/ }));
    await user.click(screen.getByRole("button", { name: "vacuum.sql" }));

    expect(router.state.location.pathname).toBe("/edit/SQL/Postgres/vacuum.sql");
    expect(screen.getByText("editing SQL/Postgres/vacuum.sql")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "SQL" }));
    expect(screen.queryByRole("button", { name: "vacuum.sql" })).not.toBeInTheDocument();
  });

  it("toggles the narrow-screen tree and dismisses it with Escape or the backdrop", async () => {
    const user = userEvent.setup();
    renderAt(<EditorPage />, "/");

    const menu = screen.getByRole("button", { name: "Open file tree" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveAttribute("aria-controls", "file-tree");

    await user.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(menu).toHaveAttribute("aria-expanded", "false");

    await user.click(menu);
    const closeButtons = screen.getAllByRole("button", { name: "Close file tree" });
    await user.click(closeButtons[1]);
    expect(menu).toHaveAttribute("aria-expanded", "false");
  });

  it("closes the narrow-screen tree after opening a file", async () => {
    const user = userEvent.setup();
    renderAt(<EditorPage />, "/");

    const menu = screen.getByRole("button", { name: "Open file tree" });
    await user.click(menu);
    await user.click(screen.getByRole("button", { name: "README.md" }));

    expect(screen.getByText("editing README.md")).toBeInTheDocument();
    expect(menu).toHaveAttribute("aria-expanded", "false");
  });

  it("opens a deep link and reveals the file in the tree", () => {
    renderAt(<EditorPage />, "/edit/KI-Chats/Codebl%C3%B6cke%20in%20Markdown.md");

    expect(screen.getByText("editing KI-Chats/Codeblöcke in Markdown.md")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Codeblöcke in Markdown.md" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("prefills the new file dialog with the selected folder", async () => {
    const user = userEvent.setup();
    renderAt(<EditorPage />, "/edit/README.md");

    await user.click(screen.getByRole("button", { name: /SQL/ }));
    await user.click(screen.getByRole("button", { name: "New file" }));

    expect(screen.getByLabelText("Folder")).toHaveValue("SQL");
  });

  it("selects the open file again when it is clicked after a folder", async () => {
    const user = userEvent.setup();
    renderAt(<EditorPage />, "/edit/README.md");
    await user.click(screen.getByRole("button", { name: "SQL" }));
    await user.click(screen.getByRole("button", { name: "README.md" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("dialog", { name: "Delete file?" })).toHaveTextContent("README.md");
  });

  it("sends users without the editor role to the unauthorized page", () => {
    vi.mocked(useGetTree).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true,
      error: new ApiError(403, null, "403"),
    } as unknown as ReturnType<typeof useGetTree>);

    renderAt(<EditorPage />, "/");

    expect(screen.getByText("unauthorized page")).toBeInTheDocument();
  });

  it("confirms a file deletion and returns to the empty editor", async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<EditorPage />, "/edit/README.md");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: "Delete file?" });
    expect(dialog).toHaveTextContent("README.md");
    expect(deleteItem).not.toHaveBeenCalled();
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Delete" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(deleteItem).toHaveBeenCalledWith({ data: { path: "README.md", type: "file", sha: "snapshot" } });
  });

  it("warns about recursive deletion and cancel leaves everything unchanged", async () => {
    const user = userEvent.setup();
    renderAt(<EditorPage />, "/edit/README.md");
    await user.click(screen.getByRole("button", { name: "SQL" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: "Delete folder?" });
    expect(dialog).toHaveTextContent("all files and folders inside it");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(deleteItem).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes the open file when its parent folder is deleted", async () => {
    const user = userEvent.setup();
    const { router } = renderAt(<EditorPage />, "/edit/SQL/Postgres/vacuum.sql");
    await user.click(screen.getByRole("button", { name: "SQL" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog", { name: "Delete folder?" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Delete" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(deleteItem).toHaveBeenCalledWith({ data: { path: "SQL", type: "dir", sha: "snapshot" } });
  });

  it("does not allow deletion when the safety check fails", async () => {
    const user = userEvent.setup();
    vi.mocked(getDeleteSnapshot).mockRejectedValue(new Error("Hidden files"));
    renderAt(<EditorPage />, "/");
    await user.click(screen.getByRole("button", { name: "SQL" }));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Hidden files");
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(deleteItem).not.toHaveBeenCalled();
  });

  it("blocks deletion of a folder containing the open file with unsaved edits", async () => {
    const user = userEvent.setup();
    renderAt(<EditorPage />, "/edit/SQL/Postgres/vacuum.sql");
    await user.click(screen.getByRole("button", { name: "Make dirty" }));
    await user.click(screen.getByRole("button", { name: "SQL" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("shows a deletion error without navigating away", async () => {
    const user = userEvent.setup();
    deleteItem.mockRejectedValue(new Error("Item changed"));
    const { router } = renderAt(<EditorPage />, "/edit/README.md");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Delete" })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Item changed");
    expect(router.state.location.pathname).toBe("/edit/README.md");
  });
});
