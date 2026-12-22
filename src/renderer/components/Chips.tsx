import type { Files } from "../hooks/useFiles";
import { image, name } from "../ui";
import { Icon } from "./Icon";
export function Chips({
  files,
  disabled,
}: {
  files: Files;
  disabled?: boolean;
}) {
  if (!files.list.length) return null;
  return (
    <ul className="chips" aria-label="첨부 파일">
      {files.list.map((p) => (
        <li key={p} title={p}>
          <Icon name={image(p) ? "image" : "file"} />
          <span>{name(p)}</span>
          <button
            className="bare"
            aria-label={name(p) + " 첨부 삭제"}
            disabled={disabled}
            onClick={() => files.remove(p)}
          >
            <Icon name="close" />
          </button>
        </li>
      ))}
    </ul>
  );
}
