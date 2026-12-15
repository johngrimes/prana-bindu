import { useState } from "react";
import { actions, attachmentDownloadUrl, attempt } from "../../api/queries";
import type { PreviewAttachment } from "../../lib/optimistic";
import { formatBytes } from "../../lib/entities";
import { Icon } from "../Icons";
import { toast } from "../Toasts";

const MAX_BYTES = 100 * 1024 * 1024;

/** Attachment list with download, delete, upload via picker or drag-drop, and image thumbnails. */
export function Attachments({ taskId, attachments }: { taskId: string; attachments: PreviewAttachment[] }) {
  const [dragOver, setDragOver] = useState(false);

  function upload(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (file.size > MAX_BYTES) {
        toast(`${file.name} is larger than 100 MB`, { kind: "error" });
        continue;
      }
      void attempt(actions.uploadAttachment(taskId, file));
    }
  }

  return (
    <div className="gambol-stack">
      {attachments.length > 0 && (
        <ul className="gambol-list" aria-label="Attachments">
          {attachments.map((a) => (
            <li key={a.id} className="gambol-list-item" data-testid="attachment">
              <span className="gambol-list-lead">
                {a.contentType.startsWith("image/") && !a.uploading ? (
                  <img src={attachmentDownloadUrl(a.id)} alt="" loading="lazy" className="gambol-thumb" />
                ) : (
                  <span className="gambol-file-tile">
                    <Icon name="file" />
                  </span>
                )}
              </span>
              <div className="gambol-list-body">
                <span className="gambol-list-title" title={a.name}>
                  {a.name}
                </span>
                <span className="gambol-list-meta">{a.uploading ? "Uploading…" : formatBytes(a.size)}</span>
              </div>
              {!a.uploading && (
                <div className="gambol-list-actions">
                  <a className="gambol-btn gambol-btn-quiet gambol-btn-icon gambol-btn-sm" href={attachmentDownloadUrl(a.id)} download={a.name} aria-label={`Download ${a.name}`}>
                    <Icon name="download" />
                  </a>
                  <button
                    type="button"
                    className="gambol-btn gambol-btn-danger-quiet gambol-btn-icon gambol-btn-sm"
                    aria-label={`Delete ${a.name}`}
                    onClick={() => void attempt(actions.deleteAttachment(taskId, a.id))}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div
        className="gambol-dropzone"
        data-state={dragOver ? "over" : undefined}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
        }}
      >
        <Icon name="upload" />
        <span>Drop files here or</span>
        <label className="gambol-btn gambol-btn-sm gambol-file">
          Add attachment
          <input
            type="file"
            multiple
            aria-label="Upload attachment"
            data-testid="attachment-input"
            onChange={(e) => {
              if (e.target.files?.length) upload(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
      </div>
    </div>
  );
}
