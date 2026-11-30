import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getDeleteSnapshot, getGetTreeQueryKey, useDeleteItem } from "../../api/generated/editor";
import type { NodeType } from "../../api/generated/model";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";

interface DeleteDialogProps {
  path: string;
  type: NodeType;
  onClose: () => void;
  onDeleted: () => void;
}

export function DeleteDialog({ path, type, onClose, onDeleted }: DeleteDialogProps) {
  const [sha, setSha] = useState<string>();
  const [error, setError] = useState<string>();
  const deletion = useDeleteItem();
  const queryClient = useQueryClient();
  const deleting = useRef(false);

  useEffect(() => {
    let active = true;
    getDeleteSnapshot({ path, type }).then(
      (snapshot) => { if (active) setSha(snapshot.sha); },
      (err: unknown) => { if (active) setError(err instanceof Error ? err.message : "Could not check the item."); },
    );
    return () => { active = false; };
  }, [path, type]);

  async function confirm() {
    if (!sha || deleting.current) return;
    deleting.current = true;
    try {
      await deletion.mutateAsync({ data: { path, type, sha } });
    } catch (err) {
      deleting.current = false;
      setError(err instanceof Error ? err.message : "The item could not be deleted.");
      return;
    }
    void queryClient.invalidateQueries({ queryKey: getGetTreeQueryKey() });
    onDeleted();
  }

  return (
    <Modal title={`Delete ${type === "dir" ? "folder" : "file"}?`} onClose={() => { if (!deleting.current) onClose(); }}>
      <p className="mb-3 text-sm break-words">
        Delete <strong>{path}</strong>{type === "dir" ? " and all files and folders inside it" : ""}?
        This creates a commit in the repository.
      </p>
      {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button onClick={() => { if (!deleting.current) onClose(); }} disabled={deletion.isPending}>Cancel</Button>
        <Button variant="primary" onClick={() => void confirm()} disabled={!sha || !!error || deletion.isPending}>
          {deletion.isPending ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </Modal>
  );
}
