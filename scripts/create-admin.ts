/**
 * Tạo tài khoản Ban giám hiệu trên máy chủ.
 *
 *     npm run create-admin -- --email hieutruong@truong.edu.vn --name "Nguyễn Văn A"
 *
 * Thiếu email hoặc tên thì script hỏi. Mật khẩu nhập ẩn hai lần, không nhận qua tham số (sẽ lộ trong
 * lịch sử lệnh). Khi stdin không phải bàn phím, mỗi câu trả lời là một dòng, theo đúng thứ tự hỏi.
 */
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { APIError } from "better-auth/api";
import { z } from "zod";
import { getDb } from "../src/db/client";
import { loadScriptEnv } from "../src/db/env";
import { getAuth, MIN_PASSWORD_LENGTH } from "../src/server/auth";

class InputError extends Error {}

interface Prompter {
  ask(question: string): Promise<string>;
  askHidden(question: string): Promise<string>;
}

/** Đọc từng phím ở chế độ thô nên mật khẩu không hiện lên màn hình. */
function readHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    const finish = (error?: Error) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      // Bỏ chuỗi điều khiển của phím mũi tên, Home, End...
      for (const char of chunk.replace(/\u001b\[[0-9;]*[A-Za-z~]/g, "")) {
        if (char === "\r" || char === "\n" || char === "\u0004") return finish();
        if (char === "\u0003") return finish(new InputError("Đã hủy."));
        if (char === "\u007f" || char === "\b") value = [...value].slice(0, -1).join("");
        else if (char >= " ") value += char;
      }
    };
    stdin.on("data", onData);
  });
}

const terminalPrompter: Prompter = {
  async ask(question) {
    const lines = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return await lines.question(question);
    } finally {
      lines.close();
    }
  },
  askHidden: readHidden,
};

async function pipedPrompter(): Promise<Prompter> {
  process.stdin.setEncoding("utf8");
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  const lines = text.split(/\r?\n/);
  const next = async () => lines.shift() ?? "";
  return { ask: next, askHidden: next };
}

async function main(): Promise<void> {
  let options: { email?: string; name?: string };
  try {
    options = parseArgs({ options: { email: { type: "string" }, name: { type: "string" } } }).values;
  } catch {
    throw new InputError(
      'Tham số không hợp lệ. Cách dùng: npm run create-admin -- --email <email> --name "<họ tên>". Mật khẩu chỉ nhập từ bàn phím.',
    );
  }
  loadScriptEnv();
  const prompter = process.stdin.isTTY ? terminalPrompter : await pipedPrompter();

  const email = z
    .email()
    .safeParse((options.email ?? (await prompter.ask("Email: "))).trim().toLowerCase());
  if (!email.success) throw new InputError("Email không hợp lệ.");
  const name = (options.name ?? (await prompter.ask("Họ tên: "))).trim();
  if (!name) throw new InputError("Chưa nhập họ tên.");
  if (name.length > 100) throw new InputError("Họ tên quá dài.");

  const password = await prompter.askHidden(`Mật khẩu (ít nhất ${MIN_PASSWORD_LENGTH} ký tự): `);
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new InputError(`Mật khẩu quá ngắn: cần ít nhất ${MIN_PASSWORD_LENGTH} ký tự.`);
  }
  if (password.length > 128) throw new InputError("Mật khẩu quá dài.");
  if ((await prompter.askHidden("Nhập lại mật khẩu: ")) !== password) {
    throw new InputError("Hai lần nhập mật khẩu không khớp.");
  }

  try {
    await getAuth().api.createUser({
      body: { email: email.data, name, password, role: "admin", data: { staffId: null } },
    });
  } catch (error) {
    if (
      error instanceof APIError &&
      error.body?.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"
    ) {
      throw new InputError(`Email ${email.data} đã có tài khoản.`);
    }
    throw error;
  } finally {
    getDb().$client.close();
  }
  console.log(`Đã tạo tài khoản Ban giám hiệu ${email.data}.`);
}

main().catch((error: unknown) => {
  if (error instanceof InputError) console.error(error.message);
  else {
    console.error("Không tạo được tài khoản. Kiểm tra đã chạy `npm run db:migrate` chưa.");
    console.error(error);
  }
  process.exitCode = 1;
});
