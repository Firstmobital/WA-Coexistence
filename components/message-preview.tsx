import type { TemplateButton } from "@/db/schema";

/** WhatsApp-ish bubble preview of a template message. */
export function MessagePreview(props: {
  headerFormat: string;
  headerUrl?: string | null;
  body: string;
  footer?: string | null;
  buttons: TemplateButton[];
}) {
  return (
    <div className="rounded-lg bg-[#e5ddd5] p-4 dark:bg-[#0b141a]">
      <div className="max-w-sm overflow-hidden rounded-lg bg-white text-sm text-black shadow dark:bg-[#202c33] dark:text-[#e9edef]">
        {props.headerFormat === "IMAGE" && props.headerUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={props.headerUrl} alt="e-card" className="max-h-72 w-full object-cover" />
        ) : props.headerFormat === "VIDEO" && props.headerUrl ? (
          <video src={props.headerUrl} className="max-h-72 w-full" controls />
        ) : props.headerFormat !== "NONE" ? (
          <div className="flex h-32 items-center justify-center bg-gray-200 text-gray-500 dark:bg-gray-700">
            {props.headerFormat === "DOCUMENT" ? "📄 PDF" : `[${props.headerFormat.toLowerCase()}]`}
          </div>
        ) : null}
        <div className="space-y-1 px-3 py-2">
          <p className="whitespace-pre-wrap break-words">{formatWa(props.body)}</p>
          {props.footer ? <p className="text-xs text-gray-500">{props.footer}</p> : null}
        </div>
        {props.buttons.map((b, i) => (
          <div key={i} className="border-t border-gray-200 py-2 text-center text-[#00a5f4] dark:border-gray-600">
            {b.type === "URL" ? "🔗 " : "↩ "}
            {b.text || "(button)"}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Minimal WhatsApp formatting: *bold*, _italic_, ~strike~. */
function formatWa(text: string): React.ReactNode[] {
  const parts = text.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
  return parts.map((p, i) => {
    if (/^\*[^*]+\*$/.test(p)) return <b key={i}>{p.slice(1, -1)}</b>;
    if (/^_[^_]+_$/.test(p)) return <i key={i}>{p.slice(1, -1)}</i>;
    if (/^~[^~]+~$/.test(p)) return <s key={i}>{p.slice(1, -1)}</s>;
    return <span key={i}>{p}</span>;
  });
}
