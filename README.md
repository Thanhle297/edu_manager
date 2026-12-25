# Quản lý phân công giảng dạy và bán trú (THCS)

Trang web dùng cho một trường THCS. Mọi dữ liệu nằm trong một file cơ sở dữ liệu trên máy chủ của
trường.

Tài liệu gồm:

1. [Phần mềm làm gì, ai dùng](#1-phần-mềm-làm-gì-ai-dùng)
2. [Chạy thử trên máy](#2-chạy-thử-trên-máy)
3. [Bắt đầu với dữ liệu thật](#3-bắt-đầu-với-dữ-liệu-thật)
4. [Đưa lên máy chủ](#4-đưa-lên-máy-chủ)
5. [Sao lưu, khôi phục, cập nhật](#5-sao-lưu-khôi-phục-cập-nhật)
6. [Sự cố thường gặp](#6-sự-cố-thường-gặp)
7. [Dành cho người phát triển](#7-dành-cho-người-phát-triển)

## 1. Phần mềm làm gì, ai dùng

- Phân công giáo viên, môn, lớp. Tính tổng tiết và thừa, thiếu so với định mức.
- Xếp thời khóa biểu bằng tay. Phần mềm chặn trùng giáo viên và trùng lớp.
- Ghi nhận giáo viên nghỉ, gợi ý và phân người dạy thay.
- Xếp lịch trực bán trú, tính công và tiền bồi dưỡng theo tháng.
- Quản lý học sinh bán trú, điểm danh, báo suất ăn.
- Xuất Excel và in.

Phần mềm không thu tiền ăn, không tự xếp thời khóa biểu, không có tài khoản phụ huynh.

Có hai vai trò:

- **Ban giám hiệu (BGH)**: nhập và sửa mọi dữ liệu, tạo tài khoản.
- **Giáo viên (GV)**: xem lịch dạy, lịch trực và công trực của mình ở "Lịch của tôi" (dùng được trên
  điện thoại). Điểm danh học sinh ở phòng mình trực hoặc lớp mình chủ nhiệm.

## 2. Chạy thử trên máy

Bước này để xem thử bằng dữ liệu giả. Không dùng cho dữ liệu thật.

Cần Node.js bản 22.12 trở lên (tải tại nodejs.org). Kiểm tra:

```bash
node -v
```

Mở cửa sổ lệnh trong thư mục mã nguồn:

```bash
npm ci
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Trên Windows dùng Command Prompt thì thay `cp` bằng `copy`.

Lệnh cuối in ra một chuỗi ngẫu nhiên. Mở file `.env`:

- dán chuỗi đó vào sau `BETTER_AUTH_SECRET=`;
- thêm một dòng `E2E_TODAY=2027-01-13` (giải thích ở dưới).

Tạo cơ sở dữ liệu, ghi dữ liệu mẫu, rồi chạy:

```bash
npm run db:migrate
npm run db:seed
npm run dev -- -H 127.0.0.1
```

Mở trình duyệt tại http://localhost:3000 (gõ đúng `localhost`, không gõ `127.0.0.1`, nếu không sẽ
không đăng nhập được).

Phần `-H 127.0.0.1` chỉ cho máy này mở trang. **Không bỏ**: tài khoản thử có mật khẩu công khai.

`db:seed` tạo sẵn ba tài khoản thử: `admin@example.com` (BGH), `gv01@example.com` (GV chủ nhiệm) và
`gv12@example.com` (GV trực). Mật khẩu ghi trong file `src/db/seed-accounts.ts`.

Dữ liệu mẫu nằm quanh tuần 11/01/2027. Dòng `E2E_TODAY=2027-01-13` trong `.env` làm phần mềm coi đó
là hôm nay. Chỉ dùng khi chạy thử.

Muốn làm lại từ đầu, dừng web (Ctrl+C) rồi chạy `npm run db:reset`. Lệnh này **xóa hết dữ liệu**
trong `data/dev.db`.

## 3. Bắt đầu với dữ liệu thật

Làm trên máy chủ sau khi cài xong (mục 4). Đăng nhập bằng tài khoản BGH.

Nhập theo đúng thứ tự dưới đây, vì mục sau dùng mục trước. Bộ chọn học kỳ ở đầu trang quyết định
bạn đang làm việc với học kỳ nào.

| Thứ tự | Trang | Việc làm |
|---|---|---|
| 1 | Danh mục > Năm học và học kỳ | Thêm năm học. Kiểm tra ngày, số tuần, định mức của hai học kỳ. Đặt học kỳ hiện tại. |
| 2 | Danh mục > Ngày nghỉ | Lễ, Tết và các ngày trường nghỉ. |
| 3 | Danh mục > Tổ chuyên môn | Các tổ. |
| 4 | Danh mục > Môn học | Mã môn, tên, tên ngắn, màu. |
| 5 | Danh mục > Lớp | Lớp, khối, phòng. |
| 6 | Danh mục > Chương trình | Số tiết mỗi tuần theo khối và học kỳ. |
| 7 | Danh mục > Khung giờ tiết | Giờ bắt đầu, kết thúc của từng tiết sáng, chiều. |
| 8 | Danh mục > Loại kiêm nhiệm | Tên nhiệm vụ và số tiết được giảm. |
| 9 | Nhân sự | Giáo viên, bảo mẫu, môn dạy, định mức riêng (hiệu trưởng, phó hiệu trưởng). |
| 10 | Nhân sự > từng người | Kiêm nhiệm. Nhập riêng cho từng học kỳ. |
| 11 | Tài khoản | Tạo tài khoản cho GV. Nhớ chọn đúng "Nhân sự", nếu không GV không thấy lịch. |
| 12 | Phân công | Phân giáo viên cho từng lớp, từng môn. |
| 13 | Thời khóa biểu | Tạo bản trống, xếp tiết, công bố. GV chỉ thấy bản đã công bố. |
| 14 | Bán trú > Cấu hình | Phòng ăn, phòng ngủ, loại ca, đơn giá. |
| 15 | Bán trú > Học sinh | "Nhập từ Excel". |
| 16 | Bán trú > Lịch trực | Xếp người trực. Tuần sau dùng "Chép tuần trước". |

Sang học kỳ 2: chọn học kỳ 2 ở đầu trang, vào Phân công, bấm "Chép từ học kỳ 1". Sang năm học mới:
thêm năm học rồi bấm "Chép lớp và chương trình từ năm trước".

### Nhập học sinh từ Excel

1. Vào Bán trú > Học sinh > "Nhập từ Excel" > "Tải file mẫu".
2. Điền vào file mẫu. Bắt buộc có: Mã học sinh, Họ tên, Lớp. Tên lớp và tên phòng phải trùng với
   tên đã tạo trên web.
3. Chọn file, xem bảng xem trước, sửa các dòng báo lỗi, rồi xác nhận.

Giới hạn: file `.xlsx`, tối đa 2 MB và 2.000 dòng. Lần đầu nên **sao lưu trước** (mục 5) và thử với
file thật của trường.

### Các con số mặc định cần đối chiếu văn bản gốc

Trường phải tự đối chiếu các số này với văn bản đang có hiệu lực trước khi dùng.

- Định mức THCS: **20 tiết/tuần** (Thông tư 99/2026/TT-BGDĐT, hiệu lực 30/11/2026). Phần mềm điền
  sẵn số này cho mỗi học kỳ mới. Hiệu trưởng (2) và phó hiệu trưởng (4) nhập ở định mức riêng.
- Giảm tiết kiêm nhiệm (số tham khảo từ báo chí, **tự nhập** ở "Loại kiêm nhiệm"): chủ nhiệm 4, tổ
  trưởng 3, tổ phó 1, phụ trách phòng bộ môn 3, phụ trách thiết bị 3.
- Chương trình, số tiết mỗi tuần (**tự nhập** ở "Chương trình"): Ngữ văn 4, Toán 4, Ngoại ngữ 1: 3,
  GDCD 1, Lịch sử và Địa lí 3, Khoa học tự nhiên 4, Công nghệ 1 (khối 8 và 9 ở học kỳ 2 là 2), Tin
  học 1, Giáo dục thể chất 2, Nghệ thuật 2, Hoạt động trải nghiệm - hướng nghiệp 3, Giáo dục địa
  phương 1.

Dạy vượt định mức vẫn lưu được. Phần mềm ghi rõ số tiết vượt.

## 4. Đưa lên máy chủ

Dùng cho máy chủ của trường hoặc VPS chạy Linux (Ubuntu hoặc Debian). Nên nhờ người biết quản trị
máy chủ làm phần này.

Cần có:

- Node.js 22.12 trở lên, cài cho cả máy (cách cài ở ngay dưới).
- Một tên miền trỏ về máy chủ, mở cổng 80 và 443.
- Caddy (cài theo hướng dẫn tại caddyserver.com).

**Không chạy `db:seed` hoặc `db:reset` trên máy chủ.** Đó là dữ liệu giả và tài khoản thử có mật
khẩu công khai.

Máy đặt tại trường không có tên miền vẫn làm được, xem mục 4.6.

### 4.0. Cài Node.js 22 cho cả máy

Dùng kho gói của NodeSource (cách cài phổ biến cho Ubuntu, Debian):

```bash
sudo apt update
sudo apt install -y curl
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
sudo bash /tmp/nodesource_setup.sh
sudo apt install -y nodejs
node -v
which npm
```

`node -v` phải từ `v22.12` trở lên. `which npm` phải in `/usr/bin/npm` (các file bên dưới dùng đường
dẫn này). Không dùng `nvm`: nó chỉ cài cho một người dùng.

### 4.1. Người dùng riêng và thư mục

Web chạy bằng người dùng `edu`, không phải `root`.

```bash
sudo useradd --system --create-home --home-dir /home/edu --shell /usr/sbin/nologin edu
sudo mkdir -p /opt/edu /var/lib/edu /var/backups/edu
sudo chown edu:edu /opt/edu /var/lib/edu /var/backups/edu
sudo chmod 700 /var/lib/edu /var/backups/edu
```

Dữ liệu nằm ở `/var/lib/edu`, **ngoài** thư mục mã nguồn `/opt/edu`.

Chép mã nguồn vào `/opt/edu`. Ví dụ, chạy từ máy đang có mã nguồn:

```bash
rsync -a --delete --include /.env.example --exclude '/.env*' --exclude /node_modules --exclude '/.next*' --exclude /data ./ tai-khoan@may-chu:/tmp/edu-src/
```

rồi trên máy chủ:

```bash
sudo rsync -a --delete --include /.env.example --exclude '/.env*' --exclude /node_modules --exclude '/.next*' /tmp/edu-src/ /opt/edu/
sudo chown -R edu:edu /opt/edu
rm -rf /tmp/edu-src
```

### 4.2. File cấu hình `/opt/edu/.env`

```bash
sudo -u edu openssl rand -base64 32
sudo -u edu nano /opt/edu/.env
```

Nội dung (thay các giá trị cho đúng):

```ini
DATABASE_PATH=/var/lib/edu/edu.db
BACKUP_DIR=/var/backups/edu
BETTER_AUTH_URL=https://truong.example.edu.vn
# BẮT BUỘC điền sau dấu bằng: chuỗi ngẫu nhiên vừa tạo ở trên.
BETTER_AUTH_SECRET=
SCHOOL_NAME="THCS Tên Trường"
```

```bash
sudo chmod 600 /opt/edu/.env
```

- `DATABASE_PATH`: đường dẫn đầy đủ, ngoài thư mục mã nguồn.
- `BETTER_AUTH_URL`: đúng địa chỉ `https://` mà mọi người gõ vào trình duyệt.
- `BETTER_AUTH_SECRET`: nếu quên điền, web từ chối chạy (không tự dùng khóa mẫu). Giữ kín. Đổi khóa thì mọi người phải đăng nhập lại.
- `NODE_ENV=production`: đặt trong file dịch vụ và trong các lệnh bên dưới.

### 4.3. Cài đặt, build, tạo cơ sở dữ liệu

```bash
cd /opt/edu
sudo -u edu -H npm ci --include=dev
sudo -u edu -H npm run build
sudo -u edu env NODE_ENV=production npm run db:migrate
```

`db:migrate` phải in ra đúng đường dẫn `/var/lib/edu/edu.db`.

Nếu `npm ci` báo lỗi khi cài `better-sqlite3`, cài thêm công cụ biên dịch:
`sudo apt install build-essential python3`.

### 4.4. Tạo tài khoản BGH đầu tiên

```bash
cd /opt/edu
sudo -u edu env NODE_ENV=production npm run create-admin -- --email hieutruong@truong.edu.vn --name "Nguyễn Văn A"
```

Máy hỏi mật khẩu hai lần (ít nhất 8 ký tự). Chữ gõ không hiện lên màn hình.

### 4.5. Dịch vụ systemd (tự chạy khi bật máy)

Tạo file `/etc/systemd/system/edu.service`:

```ini
[Unit]
Description=Web phan cong va ban tru
After=network.target

[Service]
User=edu
Group=edu
WorkingDirectory=/opt/edu
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm run start
Restart=always
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now edu
systemctl status edu
```

Xem nhật ký: `journalctl -u edu -e`.

`npm run start` chỉ nghe ở `127.0.0.1`. **Giữ nguyên như vậy.** Người ngoài chỉ được vào qua Caddy.

### 4.6. Caddy cấp HTTPS

Sửa file `/etc/caddy/Caddyfile`:

```caddyfile
truong.example.edu.vn {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Forwarded-For {remote_host}
	}
}
```

```bash
sudo systemctl reload caddy
```

Dòng `header_up` **ghi đè** `X-Forwarded-For` bằng địa chỉ thật của người truy cập. Không được bỏ:
phần mềm dùng địa chỉ này để giới hạn số lần đăng nhập (30 lần mỗi phút).

Nếu trước Caddy còn một lớp proxy khác (ví dụ Cloudflare), cấu hình này không còn đúng. Hãy hỏi
người quản trị.

#### Máy đặt tại trường, không có tên miền

Dùng tên miền thật thì đơn giản hơn (không phải cài gì lên máy người dùng). **Nên chọn nếu được.**

Nếu không, đặt cho máy chủ một địa chỉ IP cố định trong mạng trường (ví dụ `192.168.1.10`, chỉnh
trên bộ phát wifi/router). Dùng `/etc/caddy/Caddyfile` sau thay cho file ở trên:

```caddyfile
https://192.168.1.10 {
	tls internal
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Forwarded-For {remote_host}
	}
}
```

Trong `/opt/edu/.env` ghi đúng địa chỉ đó:

```ini
BETTER_AUTH_URL=https://192.168.1.10
```

```bash
sudo systemctl reload caddy
sudo systemctl restart edu
```

Caddy tự làm chứng chỉ riêng. Mỗi máy, điện thoại phải cài **chứng chỉ gốc** của Caddy thì trình
duyệt mới tin. Lấy file trên máy chủ (đường dẫn khi cài Caddy bằng gói `apt`):

```bash
sudo cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt /tmp/edu-root.crt
sudo chmod 644 /tmp/edu-root.crt
```

Chép `/tmp/edu-root.crt` sang từng máy (USB). Chỉ chép file `root.crt`, **không** chép `root.key`.

- Windows: mở file > "Install Certificate" > "Local Machine" > chọn kho "Trusted Root Certification
  Authorities".
- macOS: mở bằng Keychain Access, đặt "Always Trust".
- Android: Cài đặt > tìm "Cài chứng chỉ" > "Chứng chỉ CA" (tên mục khác nhau tùy máy).
- iPhone, iPad: mở file, cài hồ sơ trong Cài đặt, rồi vào Cài đặt > Cài đặt chung > Giới thiệu > Cài
  đặt tin cậy chứng nhận, bật cho chứng chỉ vừa cài.
- Firefox trên máy tính có kho riêng: Cài đặt > Chứng chỉ > Nhập.

## 5. Sao lưu, khôi phục, cập nhật

Bản sao lưu chứa thông tin học sinh và tài khoản. Cất nơi an toàn.

### 5.1. Sao lưu tay

Chạy được khi web đang hoạt động:

```bash
cd /opt/edu
sudo -u edu env NODE_ENV=production npm run db:backup
```

File có tên dạng `edu-20270113-230000.db` trong `/var/backups/edu`. Phần mềm giữ 30 bản mới nhất.

### 5.2. Sao lưu hằng ngày

Tạo `/etc/systemd/system/edu-backup.service`:

```ini
[Unit]
Description=Sao luu co so du lieu edu

[Service]
Type=oneshot
User=edu
Group=edu
WorkingDirectory=/opt/edu
Environment=NODE_ENV=production
ExecStart=/usr/bin/npm run db:backup
UMask=0077
```

Tạo `/etc/systemd/system/edu-backup.timer`:

```ini
[Unit]
Description=Sao luu edu moi toi

[Timer]
OnCalendar=*-*-* 23:00:00 Asia/Ho_Chi_Minh
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now edu-backup.timer
sudo systemctl start edu-backup.service
sudo ls -l /var/backups/edu
```

Lệnh cuối phải thấy một file mới. Thỉnh thoảng kiểm tra lại: `journalctl -u edu-backup -e`.

### 5.3. Chép bản sao ra nơi khác

Máy chủ hỏng ổ đĩa thì mất cả dữ liệu lẫn bản sao. Ít nhất mỗi tuần chép ra ổ USB hoặc máy khác.
Ví dụ ổ USB gắn ở `/mnt/usb`. Lệnh dưới đây kiểm tra ổ đã gắn rồi mới chép:

```bash
if mountpoint -q /mnt/usb; then
  sudo mkdir -p /mnt/usb/edu &&
  sudo cp -ru /var/backups/edu/. /mnt/usb/edu/ &&
  sync && echo "Đã chép xong." || echo "CHÉP LỖI."
else
  echo "Chưa gắn ổ USB vào /mnt/usb. Chưa chép gì."
fi
```

Chỉ rút ổ sau khi thấy "Đã chép xong." và đã `sudo umount /mnt/usb`.

Nên cất thêm một bản của file `/opt/edu/.env` ở nơi an toàn.

### 5.4. Khôi phục

**Lệnh nào báo lỗi thì dừng, chưa làm bước sau.** Làm cả năm bước trong **cùng một cửa sổ lệnh**. Nếu
lỡ đóng hoặc đổi cửa sổ, chạy lại hai dòng `BAN=...` và `cd /opt/edu` ở bước 1.

1. Chọn bản cần dùng và kiểm tra nó còn nguyên. Thay tên file cho đúng. Lệnh cuối phải in ra `ok`:

   ```bash
   sudo ls -l /var/backups/edu
   BAN=/var/backups/edu/edu-20270113-230000.db
   cd /opt/edu
   sudo -u edu node -e "const D=require('better-sqlite3'); console.log(new D(process.argv[1],{readonly:true}).pragma('integrity_check',{simple:true}))" "$BAN"
   ```

2. Dừng web.

   ```bash
   sudo systemctl stop edu
   ```

3. Cất dữ liệu hiện tại (không xóa), rồi chép bản sao vào. Lệnh chuyển cả các file `-wal`, `-shm`.
   Chép cả khối một lần; một bước lỗi thì các bước sau không chạy:

   ```bash
   CU=/var/lib/edu/truoc-khoi-phuc-$(date +%Y%m%d-%H%M%S)
   sudo test -f "$BAN" &&
   sudo -u edu mkdir "$CU" &&
   sudo sh -c "mv /var/lib/edu/edu.db* '$CU'/" &&
   sudo install -o edu -g edu -m 600 "$BAN" /var/lib/edu/edu.db &&
   echo "Đã chép bản sao. Dữ liệu cũ ở $CU" ||
   echo "DỪNG: chưa khôi phục được. Kiểm tra biến BAN (bước 1)."
   ```

4. Cập nhật cấu trúc (phòng khi bản sao cũ hơn phần mềm), rồi chạy lại web:

   ```bash
   cd /opt/edu &&
   sudo -u edu env NODE_ENV=production npm run db:migrate &&
   sudo systemctl start edu
   ```

5. Đăng nhập, kiểm tra vài dữ liệu gần nhất. Dữ liệu nhập sau thời điểm sao lưu phải nhập lại.

Nên tập khôi phục một lần trước khi cần đến.

### 5.5. Cập nhật phiên bản

Làm ngoài giờ làm việc. **Lệnh nào báo lỗi thì dừng** và quay về bản cũ (xem bên dưới).

Sao lưu, dừng web, giữ lại một bản mã nguồn đang chạy tốt:

```bash
cd /opt/edu
sudo -u edu env NODE_ENV=production npm run db:backup
sudo systemctl stop edu
sudo cp -a /opt/edu /opt/edu.truoc-$(date +%Y%m%d-%H%M)
```

Ghi lại tên file sao lưu vừa in ra. Chép mã nguồn mới đè vào `/opt/edu` như mục 4.1 (file `.env`
được giữ nguyên). Rồi:

```bash
cd /opt/edu &&
sudo -u edu -H npm ci --include=dev &&
sudo -u edu -H npm run build &&
sudo -u edu env NODE_ENV=production npm run db:migrate &&
sudo systemctl start edu
systemctl status edu
```

#### Quay về bản cũ khi cập nhật lỗi

Đưa mã nguồn cũ về (thay ngày giờ theo tên thư mục liệt kê được):

```bash
ls -d /opt/edu.truoc-*
sudo systemctl stop edu
sudo mv /opt/edu /opt/edu.loi-$(date +%Y%m%d-%H%M) &&
sudo mv /opt/edu.truoc-20270113-1700 /opt/edu
```

- Lỗi ở `npm ci` hoặc `npm run build`: cơ sở dữ liệu chưa bị đụng tới. Chạy `sudo systemctl start edu`.
- Lỗi ở `db:migrate`, hoặc web mới chạy lên nhưng sai: khôi phục cơ sở dữ liệu từ file sao lưu vừa
  ghi lại, theo mục 5.4 (bước 4 lúc này chạy bằng mã nguồn cũ).

Khi bản mới đã chạy ổn vài ngày, có thể xóa các thư mục `/opt/edu.truoc-*` cũ.

## 6. Sự cố thường gặp

**Sau khi cập nhật, trang báo lỗi; nhật ký ghi "no such column" hoặc "no such table".** Chưa cập nhật
cấu trúc cơ sở dữ liệu. Chạy:

```bash
cd /opt/edu
sudo -u edu env NODE_ENV=production npm run db:migrate
sudo systemctl restart edu
```

**GV quên mật khẩu.** BGH vào Tài khoản > "Đặt lại mật khẩu", gửi mật khẩu tạm cho GV. GV đăng nhập
rồi đổi ở "Đổi mật khẩu". Phần mềm không gửi email.

**BGH quên mật khẩu.** Nhờ một BGH khác đặt lại. Nếu không còn ai, tạo thêm một tài khoản BGH bằng
email **khác** (lệnh ở mục 4.4), đăng nhập, rồi đặt lại mật khẩu cho tài khoản cũ.

**"Hôm nay" bị sai ngày, sai giờ.** Đồng hồ máy chủ sai. Kiểm tra và bật tự đồng bộ:

```bash
timedatectl
sudo timedatectl set-ntp true
```

Phần mềm luôn hiển thị theo giờ Việt Nam, không cần đổi múi giờ máy chủ.

**Giáo viên không thấy lịch.** Tài khoản chưa gắn "Nhân sự", hoặc thời khóa biểu chưa công bố, hoặc
ngày áp dụng chưa tới.

**Đúng mật khẩu mà không đăng nhập được.** Thường do `BETTER_AUTH_URL` trong `.env` không khớp địa
chỉ đang gõ trên trình duyệt: khác `http`/`https`, khác tên miền, có hay không có `www`, gõ IP thay
vì tên, khác số cổng. Gõ đúng địa chỉ đó, hoặc sửa `.env` rồi chạy `sudo systemctl restart edu`.

**Web không chạy.** Xem `journalctl -u edu -e`. Thường gặp: thiếu `BETTER_AUTH_SECRET`, sai
`DATABASE_PATH`, hoặc chưa chạy `npm run build`.

## 7. Dành cho người phát triển

Cấu trúc:

| Thư mục | Nội dung |
|---|---|
| `src/domain/` | Hàm tính toán thuần, không phụ thuộc Next hay cơ sở dữ liệu. |
| `src/db/`, `drizzle/` | Kết nối, schema, migration (SQLite + Drizzle), dữ liệu mẫu. |
| `src/server/` | Đăng nhập (Better Auth) và kiểm tra quyền. |
| `src/features/<tên>/` | `queries.ts` (đọc), `actions.ts` (ghi), `components/`. |
| `src/app/` | Trang và route. |
| `scripts/` | Migrate, seed, reset, sao lưu, tạo admin. |
| `e2e/` | Kiểm thử Playwright. |

Lệnh kiểm tra:

```bash
npm run lint
npm run typecheck
npm test
npm run test:db
npm run build
```

Kiểm thử giao diện (lần đầu cần `npx playwright install chromium`):

```bash
npm run test:e2e
PORT=3105 npx playwright test e2e/catalog.spec.ts
```

Mỗi `PORT` có cơ sở dữ liệu `data/e2e-<PORT>.db` và thư mục build `.next-<PORT>` riêng, nên chạy song
song được trên các cổng khác nhau.

`src/server/authz-coverage.test.ts` quét mã nguồn để bảo đảm mọi truy vấn, Server Action, route và
trang đều kiểm tra quyền.

Kế hoạch và ràng buộc kỹ thuật xem `PLAN.md`.
