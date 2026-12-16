import {
  lstatSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
  unlinkSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
function atomic(path: string, text: string) {
  const tmp = path + "." + randomUUID();
  writeFileSync(tmp, text, { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}
export class Promotion {
  backup: string;
  constructor(
    public path: string,
    dir: string,
  ) {
    this.backup = join(dir, "rollback.json");
  }
  read() {
    if (!lstatSync(this.path).isFile()) throw Error("일반 파일만 허용됩니다");
    return readFileSync(this.path, "utf8");
  }
  get available() {
    return existsSync(this.backup);
  }
  apply(before: string, after: string) {
    if (this.available || before === after || this.read() !== before)
      throw Error("원본 변경 또는 중복 적용");
    atomic(this.backup, JSON.stringify({ before, after }));
    atomic(this.path, after);
  }
  undo() {
    const { before, after } = JSON.parse(readFileSync(this.backup, "utf8"));
    const current = this.read();
    if (current === after) atomic(this.path, before);
    else if (current !== before)
      throw Error("수동 변경을 보존하기 위해 중지했습니다");
    unlinkSync(this.backup);
  }
}
