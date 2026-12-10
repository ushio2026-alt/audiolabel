import { memo, useRef } from "react";
import { Textarea } from "../../components/ui/controls";
import { t } from "../../lib/i18n";

// Match complete and still-being-typed strings; unmatched punctuation stays plain.
const token = /"(?:\\[^\n]|[^"\\\n])*(?:"(\s*:)?|$)|\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/gm;
const Highlight = memo(function Highlight({ value }: { value: string }) {
  const pieces = [];
  let start = 0;
  for (const match of value.matchAll(token)) {
    // Preserve very large pasted drafts as editable text while bounding rendered spans.
    if (pieces.length >= 24_000) break;
    const index = match.index, end = index + match[0].length;
    if (index > start) pieces.push(value.slice(start, index));
    const kind = match[0][0] === '"' ? (match[1] ? "key" : "string") :
      /^[-\d]/.test(match[0]) ? "number" : "literal";
    pieces.push(<span key={index} className={`json-${kind}`}>{match[1] ? match[0].slice(0, -match[1].length) : match[0]}</span>);
    if (match[1]) pieces.push(match[1]);
    start = end;
  }
  pieces.push(value.slice(start), "\n");
  return pieces;
});

export function TemplateJsonEditor({value, onChange}: {value: string; onChange: (value: string) => void}) {
  const backdrop = useRef<HTMLPreElement>(null);
  return <span className="json-editor">
    <pre className="template-json json-highlight" aria-hidden="true" ref={backdrop}><Highlight value={value} /></pre>
    <Textarea aria-label={t("模板 JSON")} className="template-json json-input" wrap="off" spellCheck={false}
      value={value} onChange={e => onChange(e.target.value)} onScroll={e => {
        if (backdrop.current) { backdrop.current.scrollTop = e.currentTarget.scrollTop; backdrop.current.scrollLeft = e.currentTarget.scrollLeft; }
      }} />
  </span>;
}
