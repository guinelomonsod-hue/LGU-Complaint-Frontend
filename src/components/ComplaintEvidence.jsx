import { useCallback, useEffect, useRef, useState } from "react";
import { getComplaintAttachmentSignedUrl } from "../lib/api";

function displayName(attachment) {
  return attachment.file_name || "Complaint evidence";
}

function isImage(attachment) {
  return typeof attachment.mime_type === "string"
    && attachment.mime_type.startsWith("image/");
}

function formatSize(size) {
  if (!Number.isFinite(Number(size)) || Number(size) < 0) return "";
  const bytes = Number(size);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function EvidenceItem({ attachment, onPreview }) {
  const [signedUrl, setSignedUrl] = useState("");
  const [expiresAt, setExpiresAt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const imageRetry = useRef(false);

  const loadSignedUrl = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const result = await getComplaintAttachmentSignedUrl(attachment.id);
      if (!result.signed_url) throw new Error("Attachment URL is unavailable.");

      setSignedUrl(result.signed_url);
      setExpiresAt(Date.now() + (Number(result.expires_in) || 300) * 1000);
      return result.signed_url;
    } catch (requestError) {
      setError(requestError.message || "Unable to load this evidence file.");
      return "";
    } finally {
      setLoading(false);
    }
  }, [attachment.id]);

  useEffect(() => {
    let active = true;
    getComplaintAttachmentSignedUrl(attachment.id)
      .then((result) => {
        if (!active) return;
        if (!result.signed_url) throw new Error("Attachment URL is unavailable.");
        setSignedUrl(result.signed_url);
        setExpiresAt(Date.now() + (Number(result.expires_in) || 300) * 1000);
        setError("");
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || "Unable to load this evidence file.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [attachment.id]);

  async function openPreview() {
    let url = signedUrl;
    if (!url || expiresAt <= Date.now() + 15000) {
      url = await loadSignedUrl();
    }
    if (url) onPreview({ attachment, url, expiresAt, refresh: loadSignedUrl });
  }

  function handleImageError() {
    if (imageRetry.current) {
      setError("This image could not be loaded. Try refreshing the signed link.");
      return;
    }

    imageRetry.current = true;
    void loadSignedUrl();
  }

  return (
    <li className="glass-soft flex min-w-0 flex-col gap-3 rounded-xl p-3">
      {isImage(attachment) && (
        <button
          type="button"
          onClick={openPreview}
          disabled={loading || !signedUrl}
          aria-label={`Preview ${displayName(attachment)}`}
          className="relative flex h-40 w-full items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-sm text-slate-500 disabled:cursor-wait"
        >
          {signedUrl && !error ? (
            <img
              src={signedUrl}
              alt={displayName(attachment)}
              onError={handleImageError}
              className="h-full w-full object-cover"
            />
          ) : loading ? (
            <span role="status">Loading preview…</span>
          ) : (
            <span>Preview unavailable</span>
          )}
        </button>
      )}

      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-all text-sm font-medium text-slate-800">
            {displayName(attachment)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {[attachment.mime_type, formatSize(attachment.file_size)]
              .filter(Boolean)
              .join(" · ") || "Evidence file"}
          </p>
        </div>

        {loading ? (
          <span role="status" className="shrink-0 text-xs text-slate-500">
            Loading…
          </span>
        ) : error ? (
          <button
            type="button"
            onClick={() => {
              imageRetry.current = false;
              void loadSignedUrl();
            }}
            className="shrink-0 text-sm font-semibold text-emerald-800 hover:underline"
          >
            Retry
          </button>
        ) : (
          <button
            type="button"
            onClick={openPreview}
            className="shrink-0 text-sm font-semibold text-emerald-800 hover:underline"
          >
            {isImage(attachment) ? "Preview / download" : "Open / download"}
          </button>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </li>
  );
}

export default function ComplaintEvidence({ attachments = [] }) {
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!preview || !preview.url || preview.error) return undefined;

    function closeOnEscape(event) {
      if (event.key === "Escape") setPreview(null);
    }

    window.addEventListener("keydown", closeOnEscape);
    const refreshDelay = Math.max(0, preview.expiresAt - Date.now() - 15000);
    const refreshTimer = window.setTimeout(async () => {
      const refreshedUrl = await preview.refresh();
      if (refreshedUrl) {
        setPreview((current) => current && ({
          ...current,
          url: refreshedUrl,
          expiresAt: Date.now() + 300000,
        }));
      } else {
        setPreview((current) => current && ({
          ...current,
          url: "",
          error: "The secure link expired and could not be refreshed. Retry from the evidence list.",
        }));
      }
    }, refreshDelay);

    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      window.clearTimeout(refreshTimer);
    };
  }, [preview]);

  if (attachments.length === 0) return null;

  return (
    <>
      <section className="glass rounded-2xl p-6" aria-labelledby="original-evidence-title">
        <h2 id="original-evidence-title" className="text-base font-semibold text-slate-900">
          Original complaint evidence
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Files submitted by the citizen with the original complaint.
        </p>
        <ul className="mt-4 grid gap-3 sm:grid-cols-2">
          {attachments.map((attachment) => (
            <EvidenceItem
              key={attachment.id}
              attachment={attachment}
              onPreview={setPreview}
            />
          ))}
        </ul>
      </section>

      {preview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreview(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-label={`Evidence preview: ${displayName(preview.attachment)}`}
            className="modal-scrollbar max-h-[95vh] w-full max-w-5xl overflow-auto rounded-2xl bg-white p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="break-all text-sm font-semibold text-slate-900">
                {displayName(preview.attachment)}
              </h2>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            {preview.error && <p role="alert" className="mb-3 text-sm text-red-700">{preview.error}</p>}

            {preview.url && isImage(preview.attachment) ? (
              <img
                src={preview.url}
                alt={displayName(preview.attachment)}
                onError={async () => {
                  if (preview.retryCount >= 1) {
                    setPreview((current) => current && ({
                      ...current,
                      error: "This image could not be loaded. Close the preview and retry from the evidence list.",
                    }));
                    return;
                  }
                  const refreshedUrl = await preview.refresh();
                  if (refreshedUrl) setPreview((current) => current && ({
                    ...current,
                    url: refreshedUrl,
                    expiresAt: Date.now() + 300000,
                    retryCount: 1,
                  }));
                  else setPreview((current) => current && ({
                    ...current,
                    url: "",
                    error: "This image could not be loaded. Close the preview and retry from the evidence list.",
                  }));
                }}
                className="mx-auto max-h-[75vh] max-w-full object-contain"
              />
            ) : preview.url ? (
              <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl bg-slate-50 p-6 text-center">
                <span aria-hidden="true" className="rounded-lg bg-slate-200 px-3 py-2 text-xs font-bold tracking-wider text-slate-600">FILE</span>
                <p className="text-sm text-slate-600">
                  {preview.attachment.mime_type || "File"}
                </p>
                <a
                  href={preview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download={displayName(preview.attachment)}
                  className="rounded-xl bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900"
                >
                  Open or download file
                </a>
              </div>
            ) : null}

            {preview.url && isImage(preview.attachment) && (
              <div className="mt-4 flex justify-end">
                <a
                  href={preview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download={displayName(preview.attachment)}
                  className="rounded-xl bg-emerald-800 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-900"
                >
                  Open or download image
                </a>
              </div>
            )}
          </section>
        </div>
      )}
    </>
  );
}
