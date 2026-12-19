import type { Files } from "../hooks/useFiles";
import { image, name } from "../ui";
export function Chips({
  files,
  disabled,
}: {
  files: Files;
  disabled?: boolean;
}) {
  if (!files.list.length) return null;
  return (
    <ul className="chips">
      {files.list.map((p) => (
        <li key={p} title={p}>
          {image(p) ? "▣" : "▤"} {name(p)}
          <button
            aria-label={name(p) + " 첨부 삭제"}
            disabled={disabled}
            onClick={() => files.remove(p)}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
