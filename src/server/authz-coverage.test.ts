/**
 * Quét mã nguồn bằng TypeScript compiler API: mọi đường vào từ bên ngoài (đọc dữ liệu, Server Action,
 * route, page) phải kiểm tra quyền trước khi làm gì khác, và chỉ vài nơi được mở cơ sở dữ liệu.
 *
 * Quy tắc cố ý chặt: lời gọi kiểm tra quyền phải là câu lệnh ĐẦU TIÊN. Các dạng được chấp nhận:
 * 1. `await requireX()` hoặc `const ... = await requireX()`;
 * 2. `return runAction(async () => { <dạng 1> ... })`, tương tự với `exportResponse`;
 * 3. `return ham(...)` hoặc `await ham(...)` khi `ham` (trong dự án) cũng đạt quy tắc;
 * 4. `const r = await chan(); if (r) return r;` khi `chan` chỉ trả `null` sau khi đã kiểm tra quyền, và
 *    mọi `return` trong `catch` của nó đều trả kết quả của một lời gọi (lời từ chối).
 *
 * Export bí danh (`export const f = raw`, `export { raw as f }`, `export ... from`) được lần về hàm gốc;
 * không lần được thì tính là vi phạm. Trong Server Action và route ghi dữ liệu, `requireStaff()` chỉ
 * được dùng khi có tên trong `EXCEPTIONS`; còn lại phải là `requireAdmin()`.
 *
 * Những gì bộ quét KHÔNG kiểm được, phải xem khi review:
 * - nội dung của `runAction`, `exportResponse`, `page-guard` và `authz` được tin là đúng;
 * - hàm không phải đường vào (ví dụ hàm phụ đọc DB trong `src/server`) bị page gọi trước khi kiểm tra
 *   quyền; layout cũng không được quét;
 * - page có tên trong `EXCEPTIONS` không được kiểm gì thêm;
 * - `requireAdmin()` hay `requireStaff()` chỉ là quyền vào: dữ liệu GV thấy hoặc ghi có đúng là của
 *   mình hay không phải kiểm bằng test nghiệp vụ.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

type Rule = "guard" | "page" | "db-import" | "staff-write" | "use-server";

/**
 * Ngoại lệ duy nhất của cả file. `file` tính từ gốc dự án. Ngoại lệ không còn che vi phạm nào thì
 * test hỏng, để danh sách không phình ra theo thời gian.
 */
const EXCEPTIONS: readonly { rule: Rule; file: string; what?: string; reason: string }[] = [
  {
    rule: "guard",
    file: "src/app/api/auth/[...all]/route.ts",
    reason:
      "Route của Better Auth: đăng nhập phải mở cho người chưa đăng nhập; quyền từng endpoint kiểm tra ở ENDPOINT_ACCESS trong src/server/auth.ts.",
  },
  {
    rule: "db-import",
    file: "src/features/timetable/version-access.ts",
    reason:
      "Phần dùng chung của hai file Server Action thời khóa biểu (mở transaction); nơi gọi đã requireAdmin().",
  },
  {
    rule: "staff-write",
    file: "src/features/boarding-students/actions.ts",
    what: "saveStaffAttendance",
    reason:
      "GV điểm danh; action lấy staffId từ phiên và chỉ ghi học sinh mà người đó được điểm danh.",
  },
  {
    rule: "page",
    file: "src/app/page.tsx",
    reason: "Trang gốc chỉ chuyển hướng theo vai trò, không hiện dữ liệu.",
  },
  {
    rule: "page",
    file: "src/app/(auth)/dang-nhap/page.tsx",
    reason: "Trang đăng nhập, mở cho người chưa đăng nhập.",
  },
  {
    rule: "page",
    file: "src/app/(auth)/doi-mat-khau/page.tsx",
    reason:
      "Dùng chung cho BGH và GV: tự gọi requireAdmin() rồi requireStaffPage() để chọn khung giao diện.",
  },
  {
    rule: "page",
    file: "src/app/(auth)/khong-co-quyen/page.tsx",
    reason: "Trang báo từ chối, phải mở cho cả người không đủ quyền; chỉ hiện lý do.",
  },
  {
    rule: "page",
    file: "src/app/(auth)/[...khongTimThay]/page.tsx",
    reason: "Trang 404, không đọc dữ liệu.",
  },
];

const CHECKS = { module: "src/server/authz", names: ["requireAdmin", "requireStaff"] };
const PAGE_CHECKS = {
  "(admin)": "requireAdminPage",
  "(teacher)": "requireStaffPage",
} as const;
const PAGE_GUARD_MODULE = "src/lib/page-guard";
/** Hàm bọc gọi callback ngay, không đọc hay ghi gì trước đó. */
const WRAPPERS: Record<string, string> = {
  runAction: "src/lib/action",
  exportResponse: "src/features/export/response",
};
const HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const DB_CLIENT = "src/db/client";

/** File nguồn (không tính test), đường dẫn từ gốc dự án, dấu `/`. */
function readSources(): Map<string, string> {
  return new Map(
    readdirSync(path.join(ROOT, "src"), { recursive: true, encoding: "utf8" })
      .map((name) => `src/${name.split(path.sep).join("/")}`)
      .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.(test|d)\.tsx?$/.test(file))
      .sort()
      .map((file) => [file, readFileSync(path.join(ROOT, file), "utf8")]),
  );
}

type Fn = ts.FunctionLikeDeclaration;

/** Cái đứng sau một tên được export. */
type Ref =
  | { kind: "fn"; fn: Fn }
  | { kind: "local"; name: string }
  | { kind: "from"; module: string; name: string }
  | { kind: "star"; module: string }
  | { kind: "unknown" };

/** Hàm đã lần ra, cùng module chứa nó (để tra import của đúng file đó). */
type Target = [Module, Fn];

interface Module {
  file: string;
  source: ts.SourceFile;
  /** Tên cục bộ -> nơi import. */
  imports: Map<string, { module: string; name: string }>;
  functions: Map<string, Fn>;
  /** `const a = b` ở mức module: `a` -> thứ đứng sau nó. */
  aliases: Map<string, Ref>;
  /** Tên được export (giá trị). `export * from` lưu dưới khóa `* <module>`. */
  exports: Map<string, Ref>;
}

/** `actions.ts`, `publish-actions.ts`... trong feature: bắt buộc là file Server Action. */
const isActionsFile = (file: string) => /^src\/features\/.*actions\.ts$/.test(file);

/** `@/x` và đường dẫn tương đối đổi thành đường dẫn từ gốc dự án, không có đuôi. */
function resolveModule(from: string, specifier: string): string {
  if (specifier.startsWith("@/")) return `src/${specifier.slice(2)}`;
  if (specifier.startsWith(".")) return path.posix.join(path.posix.dirname(from), specifier);
  return specifier;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node)?.some((m) => m.kind === kind) ?? false);

const asFunction = (node: ts.Expression | undefined): Fn | null =>
  node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) ? node : null;

/** Hằng số viết thẳng (số, chuỗi, mảng, đối tượng của chúng): không thể là hàm. */
function isConstant(node: ts.Expression): boolean {
  if (ts.isLiteralExpression(node)) return true;
  if (
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  ) {
    return true;
  }
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return isConstant(node.expression);
  if (ts.isPrefixUnaryExpression(node)) return isConstant(node.operand);
  if (ts.isBinaryExpression(node)) return isConstant(node.left) && isConstant(node.right);
  if (ts.isArrayLiteralExpression(node)) return node.elements.every(isConstant);
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every(
      (p) => ts.isPropertyAssignment(p) && isConstant(p.initializer),
    );
  }
  return false;
}

/** Giá trị gán cho một tên; `null` khi là hằng số. */
function refOf(value: ts.Expression | undefined): Ref | null {
  const fn = asFunction(value);
  if (fn) return { kind: "fn", fn };
  if (value && ts.isIdentifier(value)) return { kind: "local", name: value.text };
  if (value && isConstant(value)) return null;
  return { kind: "unknown" };
}

function parseModule(file: string, text: string): Module {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const mod: Module = {
    file,
    source,
    imports: new Map(),
    functions: new Map(),
    aliases: new Map(),
    exports: new Map(),
  };

  for (const statement of source.statements) {
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    if (ts.isImportDeclaration(statement)) {
      const from = resolveModule(file, (statement.moduleSpecifier as ts.StringLiteral).text);
      const clause = statement.importClause;
      if (clause?.name) mod.imports.set(clause.name.text, { module: from, name: "default" });
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const name = (element.propertyName ?? element.name).text;
          mod.imports.set(element.name.text, { module: from, name });
        }
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.body) {
      const name = statement.name?.text ?? "default";
      mod.functions.set(name, statement);
      if (exported) {
        mod.exports.set(isDefault ? "default" : name, { kind: "fn", fn: statement });
      }
    } else if (ts.isVariableStatement(statement)) {
      const constant = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) {
          // `export const { GET, POST } = f()`: không biết từng tên là gì.
          for (const element of declaration.name.elements) {
            if (exported && ts.isBindingElement(element) && ts.isIdentifier(element.name)) {
              mod.exports.set(element.name.text, { kind: "unknown" });
            }
          }
          continue;
        }
        const name = declaration.name.text;
        // `let` có thể bị gán lại sau đó nên không lần theo.
        const ref: Ref | null = constant ? refOf(declaration.initializer) : { kind: "unknown" };
        if (!ref) continue;
        if (ref.kind === "fn") mod.functions.set(name, ref.fn);
        mod.aliases.set(name, ref);
        if (exported) mod.exports.set(name, ref);
      }
    } else if (ts.isClassDeclaration(statement) && exported) {
      mod.exports.set(statement.name?.text ?? "default", { kind: "unknown" });
    } else if (ts.isExportAssignment(statement)) {
      const ref = refOf(statement.expression);
      if (ref) mod.exports.set("default", ref);
    } else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const from = statement.moduleSpecifier as ts.StringLiteral | undefined;
      const specifier = from && resolveModule(file, from.text);
      const clause = statement.exportClause;
      if (!clause) {
        mod.exports.set(`* ${specifier}`, { kind: "star", module: specifier! });
      } else if (ts.isNamespaceExport(clause)) {
        mod.exports.set(clause.name.text, { kind: "unknown" });
      } else {
        for (const element of clause.elements) {
          if (element.isTypeOnly) continue;
          const name = (element.propertyName ?? element.name).text;
          mod.exports.set(
            element.name.text,
            specifier ? { kind: "from", module: specifier, name } : { kind: "local", name },
          );
        }
      }
    }
  }
  return mod;
}

function containsCall(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    (ts.forEachChild(node, (child) => containsCall(child) || undefined) ?? false)
  );
}

function hasDirective(statements: readonly ts.Statement[], directive: string): boolean {
  for (const statement of statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
    if (statement.expression.text === directive) return true;
  }
  return false;
}

/** Hàm có `"use server"` ở đầu thân (action khai báo ngay trong component). */
function inlineActions(source: ts.SourceFile): Fn[] {
  const found: Fn[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) {
      const body = (node as Fn).body;
      if (body && ts.isBlock(body) && hasDirective(body.statements, "use server")) {
        found.push(node as Fn);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Lời gọi trong `await f(...)` hoặc `f(...)`, chỉ khi `f` là tên đơn. */
function namedCall(node: ts.Expression | undefined) {
  if (!node) return null;
  const awaited = ts.isAwaitExpression(node);
  const call = ts.isAwaitExpression(node) ? node.expression : node;
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return null;
  return { awaited, name: call.expression.text, args: call.arguments };
}

/** Câu lệnh đầu tiên dạng `await f()` hoặc `const x = await f()`. */
function leadingExpression(statement: ts.Statement | undefined): ts.Expression | undefined {
  if (!statement) return undefined;
  if (ts.isExpressionStatement(statement)) return statement.expression;
  if (ts.isReturnStatement(statement)) return statement.expression;
  if (ts.isVariableStatement(statement)) {
    const [first] = statement.declarationList.declarations;
    return first?.initializer;
  }
  return undefined;
}

class Project {
  private readonly modules = new Map<string, Module>();

  constructor(sources: ReadonlyMap<string, string>) {
    for (const [file, text] of sources) this.modules.set(file, parseModule(file, text));
  }

  all(): Module[] {
    return [...this.modules.values()];
  }

  private find(module: string): Module | undefined {
    return ["", ".ts", ".tsx", "/index.ts", "/index.tsx"]
      .map((suffix) => this.modules.get(module + suffix))
      .find(Boolean);
  }

  private imported(mod: Module, local: string, module: string, name: string): boolean {
    const from = mod.imports.get(local);
    return from?.module === module && from.name === name;
  }

  private statements(fn: Fn): ts.Statement[] {
    // Giá trị mặc định của tham số chạy trước thân hàm, nên không được có lời gọi nào.
    if (fn.parameters.some((p) => containsCall(p))) return [];
    const body = fn.body;
    if (!body) return [];
    if (!ts.isBlock(body)) return [ts.factory.createReturnStatement(body)];
    return body.statements.filter(
      (s) => !(ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)),
    );
  }

  /** Tên check (`requireAdmin`/`requireStaff`) nếu `call` là lời gọi thật, ngược lại `null`. */
  private checkName(mod: Module, call: ReturnType<typeof namedCall>): string | null {
    if (!call || !call.awaited || call.args.length > 0) return null;
    return CHECKS.names.find((name) => this.imported(mod, call.name, CHECKS.module, name)) ?? null;
  }

  /** Lần một `Ref` về hàm gốc; `null` khi không lần được. */
  private follow(mod: Module, ref: Ref, seen: Set<Ref> = new Set()): Target | null {
    if (seen.has(ref)) return null;
    seen.add(ref);
    if (ref.kind === "fn") return [mod, ref.fn];
    if (ref.kind === "from") return this.exported(ref.module, ref.name, seen);
    if (ref.kind !== "local") return null;
    const fn = mod.functions.get(ref.name);
    if (fn) return [mod, fn];
    const alias = mod.aliases.get(ref.name);
    if (alias) return this.follow(mod, alias, seen);
    const from = mod.imports.get(ref.name);
    return from ? this.exported(from.module, from.name, seen) : null;
  }

  private exported(module: string, name: string, seen: Set<Ref>): Target | null {
    const other = this.find(module);
    if (!other) return null;
    const own = other.exports.get(name);
    if (own) return this.follow(other, own, seen);
    for (const ref of other.exports.values()) {
      if (ref.kind !== "star" || seen.has(ref)) continue;
      seen.add(ref);
      const found = this.exported(ref.module, name, seen);
      if (found) return found;
    }
    return null;
  }

  /** Mọi tên được export, đã trải `export * from`; `ref` là `null` khi không trải được. */
  private exportsOf(mod: Module, seen: Set<Module> = new Set()): [string, Module, Ref][] {
    if (seen.has(mod)) return [];
    seen.add(mod);
    return [...mod.exports].flatMap(([name, ref]): [string, Module, Ref][] => {
      if (ref.kind !== "star") return [[name, mod, ref]];
      const other = this.find(ref.module);
      return other ? this.exportsOf(other, seen) : [["*", mod, { kind: "unknown" }]];
    });
  }

  /** `try { await requireX(); return null } catch { trả khác null hoặc ném tiếp }`. */
  private isGate(mod: Module, fn: Fn): boolean {
    const [only, ...rest] = this.statements(fn);
    if (rest.length > 0 || !only || !ts.isTryStatement(only) || only.finallyBlock) return false;
    const first = only.tryBlock.statements[0];
    if (!first || !this.checkName(mod, namedCall(leadingExpression(first)))) return false;
    const handler = only.catchClause?.block;
    const last = handler?.statements.at(-1);
    if (!handler || !last) return false;
    if (!ts.isThrowStatement(last) && !ts.isReturnStatement(last)) return false;
    // Mọi `return` trong `catch` phải là một lời từ chối, không thì lỗi quyền bị nuốt.
    const passes = (node: ts.Node): boolean =>
      (ts.isReturnStatement(node) &&
        !(
          node.expression &&
          (ts.isCallExpression(node.expression) || ts.isNewExpression(node.expression))
        )) ||
      (ts.forEachChild(node, (child) => passes(child) || undefined) ?? false);
    return !passes(handler);
  }

  /**
   * Check mà hàm đi qua trước khi làm việc khác (`requireAdmin` hoặc `requireStaff`), `null` khi không
   * có.
   */
  guardOf(mod: Module, fn: Fn, seen: Set<Fn> = new Set()): string | null {
    if (seen.has(fn)) return null;
    seen.add(fn);
    const [first, second] = this.statements(fn);
    if (!first) return null;
    const call = namedCall(leadingExpression(first));
    if (!call) return null;
    const direct = this.checkName(mod, call);
    if (direct) return direct;

    const wrapper = WRAPPERS[call.name];
    if (wrapper && this.imported(mod, call.name, wrapper, call.name)) {
      const [callback, ...others] = call.args;
      const inner = asFunction(callback);
      if (!inner || others.some(containsCall)) return null;
      return this.guardOf(mod, inner, seen);
    }

    const target = this.follow(mod, { kind: "local", name: call.name });
    if (!target || call.args.some(containsCall)) return null;

    // `const refused = await chan(); if (refused) return refused;`
    if (ts.isVariableStatement(first) && call.awaited && this.isGate(...target)) {
      const [declaration] = first.declarationList.declarations;
      const variable = ts.isIdentifier(declaration!.name) ? declaration!.name.text : null;
      const stops =
        !!variable &&
        !!second &&
        ts.isIfStatement(second) &&
        second.expression.getText(mod.source) === variable &&
        ts.isReturnStatement(second.thenStatement) &&
        second.thenStatement.expression?.getText(mod.source) === variable;
      return stops ? this.gateCheck(...target) : null;
    }
    // Chuyển tiếp: hàm được gọi phải tự kiểm tra trước.
    const delegates = ts.isReturnStatement(first) || call.awaited;
    return delegates ? this.guardOf(...target, seen) : null;
  }

  /** Check mà cổng gác (đã qua `isGate`) gọi. */
  private gateCheck(mod: Module, fn: Fn): string | null {
    const [only] = this.statements(fn) as [ts.TryStatement];
    return this.checkName(mod, namedCall(leadingExpression(only.tryBlock.statements[0])));
  }

  /** Đường vào cần `requireAdmin()`/`requireStaff()`. `writes`: Server Action hoặc route ghi dữ liệu. */
  entryPoints(): { mod: Module; name: string; target: Target | null; writes: boolean }[] {
    return this.all().flatMap((mod) => {
      const isQueries = /^src\/features\/.+\/queries\.ts$/.test(mod.file);
      const isServer =
        hasDirective(mod.source.statements, "use server") || isActionsFile(mod.file);
      const isRoute = /^src\/app\/(.+\/)?route\.tsx?$/.test(mod.file);
      const exported = (isQueries || isServer || isRoute ? this.exportsOf(mod) : [])
        .filter(([name]) => isQueries || isServer || HTTP_METHODS.has(name) || name === "*")
        .map(([name, owner, ref]) => ({
          mod,
          name,
          target: this.follow(owner, ref),
          writes: isServer || (isRoute && !["GET", "HEAD", "OPTIONS"].includes(name)),
        }));
      const inline = inlineActions(mod.source).map((fn) => ({
        mod,
        name: "use server trong thân hàm",
        target: [mod, fn] as Target,
        writes: true,
      }));
      return [...exported, ...inline];
    });
  }

  /** Mọi page; `check` là `null` với page ngoài hai nhóm có quy ước. */
  pages(): { mod: Module; check: string | null }[] {
    return this.all()
      .filter((mod) => /^src\/app\/(.+\/)?page\.tsx?$/.test(mod.file))
      .map((mod) => ({
        mod,
        check:
          Object.entries(PAGE_CHECKS).find(([group]) =>
            mod.file.startsWith(`src/app/${group}/`),
          )?.[1] ?? null,
      }));
  }

  /** Quy ước của dự án: mỗi page tự gọi ở dòng đầu, layout không tính (xem `src/lib/page-guard.ts`). */
  private pageGuarded(mod: Module, check: string): boolean {
    const ref = mod.exports.get("default");
    const target = ref && this.follow(mod, ref);
    if (!target) return false;
    const [owner, fn] = target;
    const call = namedCall(leadingExpression(this.statements(fn)[0]));
    return !!call && call.awaited && this.imported(owner, call.name, PAGE_GUARD_MODULE, check);
  }

  /** Có lấy giá trị (không chỉ kiểu) từ `src/db/client` hay không. */
  private importsDbClient(mod: Module): boolean {
    const isClient = (specifier: ts.Expression | undefined) =>
      !!specifier &&
      ts.isStringLiteralLike(specifier) &&
      resolveModule(mod.file, specifier.text).replace(/\.tsx?$/, "") === DB_CLIENT;

    const visit = (node: ts.Node): boolean => {
      if (ts.isImportDeclaration(node) && isClient(node.moduleSpecifier)) {
        const clause = node.importClause;
        if (!clause) return true;
        if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return false;
        const bindings = clause.namedBindings;
        return (
          !!clause.name ||
          !bindings ||
          !ts.isNamedImports(bindings) ||
          bindings.elements.some((e) => !e.isTypeOnly)
        );
      }
      if (ts.isExportDeclaration(node) && isClient(node.moduleSpecifier)) {
        const clause = node.exportClause;
        return (
          !node.isTypeOnly &&
          (!clause || !ts.isNamedExports(clause) || clause.elements.some((e) => !e.isTypeOnly))
        );
      }
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText(mod.source) === "require") &&
        isClient(node.arguments[0])
      ) {
        return true;
      }
      return ts.forEachChild(node, (child) => visit(child) || undefined) ?? false;
    };
    return visit(mod.source);
  }

  violations(): { rule: Rule; file: string; what: string }[] {
    const entries = this.entryPoints().map((entry) => ({
      ...entry,
      check: entry.target && this.guardOf(...entry.target),
    }));
    const guards = entries
      .filter((entry) => !entry.check)
      .map(({ mod, name }) => ({ rule: "guard" as const, file: mod.file, what: name }));
    const staffWrites = entries
      .filter((entry) => entry.writes && entry.check === "requireStaff")
      .map(({ mod, name }) => ({ rule: "staff-write" as const, file: mod.file, what: name }));
    const pages = this.pages()
      .filter(({ mod, check }) => !check || !this.pageGuarded(mod, check))
      .map(({ mod, check }) => ({
        rule: "page" as const,
        file: mod.file,
        what: check ?? "ngoài (admin) và (teacher)",
      }));
    const directives = this.all()
      .filter(
        (mod) => isActionsFile(mod.file) && !hasDirective(mod.source.statements, "use server"),
      )
      .map((mod) => ({ rule: "use-server" as const, file: mod.file, what: "thiếu use server" }));
    const imports = this.all()
      .filter(
        (mod) =>
          !/^src\/(server|db)\//.test(mod.file) &&
          !/\/queries\.ts$/.test(mod.file) &&
          !hasDirective(mod.source.statements, "use server") &&
          this.importsDbClient(mod),
      )
      .map((mod) => ({ rule: "db-import" as const, file: mod.file, what: "@/db/client" }));
    return [...guards, ...staffWrites, ...pages, ...directives, ...imports];
  }
}

const sources = readSources();
const project = new Project(sources);
const found = project.violations();
const covers = (e: (typeof EXCEPTIONS)[number], v: { rule: Rule; file: string; what: string }) =>
  e.rule === v.rule && e.file === v.file && (e.what === undefined || e.what === v.what);
const excepted = (v: { rule: Rule; file: string; what: string }) =>
  EXCEPTIONS.some((e) => covers(e, v));
const unexpected = (rule: Rule) =>
  found.filter((v) => v.rule === rule && !excepted(v)).map((v) => `${v.file}: ${v.what}`);

describe("kiểm tra quyền trong mã nguồn", () => {
  it("quét đúng phạm vi, không rỗng", () => {
    const files = new Set(project.entryPoints().map(({ mod }) => mod.file));
    const count = (pattern: RegExp) => [...files].filter((file) => pattern.test(file)).length;
    expect(count(/\/queries\.ts$/)).toBeGreaterThanOrEqual(11);
    expect(count(/actions\.ts$/)).toBeGreaterThanOrEqual(9);
    expect(count(/\/route\.ts$/)).toBeGreaterThanOrEqual(8);
    expect(project.pages().length).toBeGreaterThanOrEqual(16);
  });

  it("queries, Server Action và route kiểm tra quyền trước mọi việc khác", () => {
    expect(unexpected("guard")).toEqual([]);
  });

  it("page của BGH và GV gọi kiểm tra quyền ở dòng đầu; page khác phải có lý do", () => {
    expect(unexpected("page")).toEqual([]);
  });

  it("ghi dữ liệu chỉ cần requireStaff() khi có trong danh sách", () => {
    expect(unexpected("staff-write")).toEqual([]);
  });

  it("file actions.ts có \"use server\"", () => {
    expect(unexpected("use-server")).toEqual([]);
  });

  it("chỉ tầng dữ liệu được lấy giá trị từ @/db/client", () => {
    expect(unexpected("db-import")).toEqual([]);
  });

  it("mỗi ngoại lệ có lý do và còn được dùng", () => {
    const unused = EXCEPTIONS.filter(
      (e) => !e.reason.trim() || !found.some((v) => covers(e, v)),
    );
    expect(unused).toEqual([]);
  });
});

describe("bộ quét bắt được lỗi", () => {
  const head = `"use server";
import { runAction } from "@/lib/action";
import { requireAdmin } from "@/server/authz";
import { getDb } from "@/db/client";
`;
  const violationsOf = (files: Record<string, string>) =>
    new Project(new Map(Object.entries(files))).violations().map((v) => `${v.rule} ${v.what}`);
  const action = (body: string) =>
    violationsOf({ "src/features/x/actions.ts": `${head}export async function f() {${body}}` });

  const raw = `export async function raw() {}`;
  const safe = `import { requireAdmin } from "@/server/authz";
    export async function raw() { await requireAdmin(); }`;

  it.each([
    ["export const f = hàm import", `import { raw } from "./raw"; export const f = raw;`],
    ["export { raw as f } sau import", `import { raw } from "./raw"; export { raw as f };`],
    ["re-export có tên", `export { raw as f } from "./raw";`],
    ["export default hàm import", `import { raw } from "./raw"; export default raw;`],
  ])("lần theo bí danh: %s", (_, text) => {
    const file = "src/features/x/queries.ts";
    const violations = (source: string) =>
      violationsOf({ [file]: text, "src/features/x/raw.ts": source });
    expect(violations(raw)).toHaveLength(1);
    expect(violations(safe)).toEqual([]);
  });

  it.each([
    ["export const f = hàm cục bộ", `export const f = raw;`],
    ["export const qua hai bí danh", `const a = raw; export const f = a;`],
    ["export { raw as f }", `export { raw as f };`],
  ])("lần theo bí danh trong cùng file: %s", (_, alias) => {
    const violations = (source: string) =>
      violationsOf({
        "src/features/x/queries.ts": `${source.replace("export async", "async")}\n${alias}`,
      });
    expect(violations(raw)).toEqual(["guard f"]);
    expect(violations(safe)).toEqual([]);
  });

  it("export * from: kiểm từng hàm của file gốc", () => {
    const files = {
      "src/features/x/queries.ts": `export * from "./raw";`,
      "src/features/x/raw.ts": raw,
    };
    expect(violationsOf(files)).toEqual(["guard raw"]);
    expect(violationsOf({ ...files, "src/features/x/raw.ts": safe })).toEqual([]);
  });

  it.each([
    ["export const GET = handler", `async function handler() {} export const GET = handler;`],
    ["export const GET = hàm không rõ", `export const GET = make();`],
    ["re-export từ thư viện", `export { GET } from "some-lib";`],
    ["export * từ thư viện", `export * from "some-lib";`],
    ["export const lấy từ thuộc tính", `import * as h from "./h"; export const GET = h.get;`],
  ])("route không lần được hoặc không kiểm: %s", (_, text) => {
    expect(violationsOf({ "src/app/api/x/route.ts": text })).toHaveLength(1);
  });

  it("ghi dữ liệu bằng requireStaff() là vi phạm, đọc thì không", () => {
    const body = `import { requireStaff } from "@/server/authz";
      export async function POST() { await requireStaff(); }`;
    expect(violationsOf({ "src/app/api/x/route.ts": body })).toEqual(["staff-write POST"]);
    expect(violationsOf({ "src/app/api/x/route.ts": body.replace("POST", "GET") })).toEqual([]);
    expect(violationsOf({ "src/features/x/actions.ts": `"use server";\n${body}` })).toEqual([
      "staff-write POST",
    ]);
  });

  it("actions.ts thiếu use server, page ngoài hai nhóm", () => {
    expect(violationsOf({ "src/features/x/actions.ts": safe })).toEqual([
      "use-server thiếu use server",
    ]);
    expect(violationsOf({ "src/app/moi/page.tsx": `export default function P() {}` })).toEqual([
      "page ngoài (admin) và (teacher)",
    ]);
  });

  it.each([
    ["nuốt lỗi rồi đi tiếp", `try { await requireAdmin(); } catch {} return null;`],
    ["trả null trong catch", `try { await requireAdmin(); return null; } catch { return null; }`],
    ["trả undefined trong catch", `try { await requireAdmin(); return null; } catch { return undefined; }`],
    [
      "một nhánh trả null",
      `try { await requireAdmin(); return null; } catch (e) { if (e) return null; throw e; }`,
    ],
  ])("cổng gác %s", (_, gate) => {
    const text = `"use server";
      import { requireAdmin } from "@/server/authz";
      async function denied() {${gate}}
      export async function f() { const r = await denied(); if (r) return r; }`;
    expect(violationsOf({ "src/x.ts": text })).toEqual(["guard f"]);
  });

  it("catch bọc lời kiểm tra rồi ghi tiếp là vi phạm", () => {
    expect(action(`try { await requireAdmin(); } catch {} getDb();`)).toEqual(["guard f"]);
    expect(action(`await requireAdmin().catch(() => null); getDb();`)).toEqual(["guard f"]);
  });

  it("chấp nhận các dạng đúng", () => {
    expect(action(`await requireAdmin(); getDb();`)).toEqual([]);
    expect(action(`return runAction(async () => { await requireAdmin(); getDb(); });`)).toEqual([]);
  });

  it.each([
    ["thiếu lời gọi", `return runAction(async () => { getDb(); });`],
    ["gọi sau truy vấn", `getDb(); await requireAdmin();`],
    ["quên await", `requireAdmin(); getDb();`],
    ["truy vấn trong tham số hàm bọc", `return runAction(async () => { await requireAdmin(); }, m());`],
    ["gọi trong nhánh điều kiện", `if (Math.random()) { await requireAdmin(); } getDb();`],
  ])("từ chối: %s", (_, body) => {
    expect(action(body)).toEqual(["guard f"]);
  });

  it("không tin hàm tự đặt trùng tên requireAdmin", () => {
    const text = `"use server";
      async function requireAdmin() {}
      export async function f() { await requireAdmin(); }`;
    expect(violationsOf({ "src/x.ts": text })).toEqual(["guard f"]);
  });

  it("bắt được Server Action viết trong component", () => {
    const text = `export default function C() { async function save() { "use server"; } }`;
    expect(violationsOf({ "src/components/c.tsx": text })).toEqual([
      "guard use server trong thân hàm",
    ]);
  });

  it("bắt được khi bỏ requireAdmin() ở một hàm thật", () => {
    const file = "src/features/catalog/queries.ts";
    const broken = new Map(sources).set(
      file,
      sources.get(file)!.replace("await requireAdmin();", ""),
    );
    const added = new Project(broken).violations().filter((v) => !excepted(v));
    expect(added).toEqual([{ rule: "guard", file, what: "listSchoolYears" }]);
  });

  it("bắt được import cơ sở dữ liệu ngoài tầng dữ liệu, bỏ qua import kiểu", () => {
    const value = `import { getDb } from "@/db/client";`;
    const type = `import type { Db } from "@/db/client";`;
    expect(violationsOf({ "src/lib/a.ts": value })).toEqual(["db-import @/db/client"]);
    expect(violationsOf({ "src/lib/a.ts": type })).toEqual([]);
  });
});
