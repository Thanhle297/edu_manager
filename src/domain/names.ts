import type { Named, StaffName } from "./types";

const collator = new Intl.Collator("vi", { sensitivity: "variant", numeric: true });

function splitName(fullName: string): { given: string; rest: string } {
  const words = fullName.trim().split(/\s+/);
  return { given: words[words.length - 1], rest: words.slice(0, -1).join(" ") };
}

/** So sánh họ tên theo lối Việt Nam: tên trước, rồi đến họ và tên đệm. */
export function compareVietnameseNames(a: string, b: string): number {
  const left = splitName(a);
  const right = splitName(b);
  return collator.compare(left.given, right.given) || collator.compare(left.rest, right.rest);
}

/** Tra tên theo id; không tìm thấy thì trả `<nhãn> #<id>` để thông điệp vẫn đọc được. */
export function nameLookup(items: readonly Named[], label: string): (id: number) => string {
  const names = new Map(items.map((item) => [item.id, item.name]));
  return (id) => names.get(id) ?? `${label} #${id}`;
}

/** Như `nameLookup`, dành cho nhân sự. */
export function staffNameLookup(staff: readonly StaffName[]): (id: number) => string {
  const names = new Map(staff.map((person) => [person.id, person.fullName]));
  return (id) => names.get(id) ?? `Nhân sự #${id}`;
}
