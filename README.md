# TaleForge — Web Visual Novel Engine & Studio Platform

> **Nền tảng sáng tác, chạy thử và xuất bản Visual Novel hoàn toàn trên trình duyệt Web.**

[![CI](https://github.com/agutyauno/vn_engine_web/actions/workflows/ci.yml/badge.svg)](https://github.com/agutyauno/vn_engine_web/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node.js-%3E%3D20-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-12.x-orange.svg)](https://pnpm.io/)

---

## 📖 Giới Thiệu Dự Án

**TaleForge** là engine và studio visual novel chạy trên trình duyệt: viết kịch bản `.vns`, quản lý tài nguyên, chạy thử và xuất bản thành gói web chơi được:

- **Không cần máy chủ**: editor lưu project trong IndexedDB của trình duyệt, không cần tài khoản.
- **Ngôn ngữ kịch bản VNS**: cú pháp ngắn gọn, dễ đọc.
- **Máy ảo bytecode**: hỗ trợ tua lại (rollback) và Save/Load.
- **Đồ họa PixiJS v8**: tự vẽ khung thay thế khi chưa có ảnh.

### Phạm vi hiện tại

Giai đoạn này hoàn thiện các tính năng **chạy offline**. Các tính năng cần cloud (tài khoản, đồng bộ project, link chơi trực tuyến) được hoãn; `db/schema.sql` là bản thiết kế chuẩn bị sẵn và chưa được ứng dụng sử dụng.

---

## 🌟 Tính Năng Nổi Bật

### 1. Ngôn ngữ Kịch bản VNS DSL (Visual Novel Script)

- **Kịch bản phân đoạn**: Khai báo `scene` và các sub-scene cục bộ (`scene .sub`).
- **Thoại**: `alice: "..."`, tên viết trực tiếp `"???": "..."`, hoặc dẫn truyện chỉ có chuỗi `"..."`. Ẩn khung thoại bằng `hide dialogue`.
- **Phân định phạm vi biến (Variable Scoping)**:
  - Khai báo ngoài scene (`define affection = 0`) $\rightarrow$ Biến **Global** (lưu trữ trọn đời game).
  - Khai báo trong scene (`define counter = 0`) $\rightarrow$ Biến **Local** (phạm vi riêng, reset khi vào lại scene).
  - Tái gán an toàn bằng `~ bien = gia_tri` (Strict Mode: bắt lỗi nếu biến chưa từng được `define`).
- **Cấu trúc điều khiển**: Rẽ nhánh `if / else`, vòng lặp `while`, nhảy `goto`, gọi hàm có hồi quy `call ... return`, tạm dừng tự động `wait 0.5s`, chờ người chơi `pause`, nhập liệu người chơi `input <var> "<prompt>"`, xem cận cảnh vật phẩm `inspect`, kết thúc `end`.
- **Lựa chọn phân nhánh (`choice`)**: Hỗ trợ lựa chọn có điều kiện lồng nhau `if`.

### 2. Nội Suy Chuỗi & Thẻ Nhịp Điệu Typewriter

- **Nội suy biểu thức**: Nhúng biến `{playerName}` hoặc phép toán an toàn `{gold - cost}` vào câu thoại và nhãn lựa chọn.
- **Bộ lọc định dạng (Filters)**: `{gold:comma}` (phân cách hàng nghìn `1,500,000`), `{name:upper}`, `{name:capitalize}`, `{rate:round}`.
- **Giá trị dự phòng (Fallback)**: `{nickname ?? "Khách lạ"}`.
- **Thẻ điều khiển Typewriter**:
  - Tạm dừng kịch tính: `{pause:0.8s}` hoặc `{wait:0.8s}`.
  - Tốc độ gõ chữ linh hoạt: `{speed:slow}`, `{speed:normal}`, `{speed:fast}`.
  - Đổi màu chữ cục bộ: `{color:#38bdf8}vật phẩm đặc biệt{/color}` (100% XSS-Safe qua text nodes).

### 3. Đồ Họa & Điều Khiển Hình Ảnh (Transforms & Motion System)

- **Biến đổi hình học (Transforms)**:
  - Phóng to / thu nhỏ linh hoạt (`scale`, `scaleX`, `scaleY`).
  - Xoay đa chiều theo góc độ (`rotate: 15`, `rotate: -30`).
  - Lật gương tức thì (`flipX: true`, `flipY: true`).
  - Tùy chỉnh độ mờ / trong suốt (`alpha: 0.0` đến `1.0`).
- **Định vị & Bố cục tinh tế**:
  - Căn nhanh qua vị trí chuẩn hóa (`position: "left" | "center" | "right"`).
  - Tọa độ tỷ lệ tương đối (`x`, `y` từ `0.0` đến `1.0`).
  - Dịch chuyển bù đắp điểm ảnh (`offsetX`, `offsetY` dạng pixel).
- **Preset Chuyển Động & Hiệu Ứng Phong Phú**:
  - `shake` (rung chấn kinh ngạc/va đập), `hop` (nhảy cẫng vui sướng), `bounce` (tưng nảy), `wobble` (lắc lư bối rối), `pop` (nhún nảy xuất hiện), `zoom`, `slide`, `fade`.
  - Bộ hàm gia tốc (Easing): `linear`, `ease_in`, `ease_out`, `ease_in_out`, `bounce`, `elastic`.
- Áp dụng đồng bộ cho cả sprite nhân vật (`show`) lẫn phông nền (`background`).

### 4. Studio Biên Kịch (Web Editor)

- **Monaco Editor** với tô màu cú pháp, autocomplete, báo lỗi theo thời gian thực và định dạng mã (`Shift + Alt + F` hoặc menu chuột phải).
- **Thư viện Asset**: tải lên ảnh nền, sprite (theo `tag`/`variant`), nhạc và âm thanh; cảnh báo khi xoá asset đang được dùng.
- **Chạy thử** trong cửa sổ rời (pop-out) kết nối qua `postMessage`; Play, Run from Cursor, tự nạp lại khi sửa kịch bản.
- **Công cụ kiểm tra khi chạy thử**: drawer dưới gồm Problems (gộp lỗi biên dịch, tài nguyên và lỗi runtime), Watch (theo dõi biến global/local & Inject giá trị) và Console.
- **An toàn dữ liệu cục bộ**: lưu trữ tự động/thủ công vào IndexedDB kèm nháp khẩn cấp (Manual Save draft recovery) và cảnh báo rời trang khi còn thay đổi chưa lưu.
- **Xuất bản**: ZIP web chạy được ngay (itch.io hoặc host tĩnh).
- **Sao lưu và khôi phục**: tải project thành một ZIP kèm toàn bộ asset (từ thẻ project hoặc Export), nhập lại bằng nút Import ở Hub.

### 5. Trình Phát (Runtime Player)

- Màn hình tiêu đề, **Save/Load** 6 ô kèm ảnh thu nhỏ và ô lưu nhanh (F5/F9).
- **Rollback** từng bước, **Backlog**, chế độ đọc tự động (**Auto**) và tua qua đoạn đã đọc (**Skip**).
- Cài đặt âm lượng 4 kênh, tốc độ chữ, cỡ chữ, độ mờ khung thoại, toàn màn hình; ẩn giao diện bằng phím `H` hoặc chuột phải.

### Giới hạn đã biết

- Display và Gameplay Settings đã được áp dụng cho preview, player và gói Web ZIP; HUD hiện co giãn đều, chưa có layout riêng cho màn hình ngang và dọc.
- Chưa có cú pháp gọi custom script, chưa có bản desktop, chưa có tính năng cloud (đăng nhập, đồng bộ, playable link).
- Cửa sổ chạy thử mặc định kết nối player tại `http://localhost:3000` (có thể đổi bằng biến môi trường `VITE_PREVIEW_URL` ở editor và `VITE_EDITOR_ORIGIN` ở player).

---

## 🏛️ System Overview

TaleForge is architected as a decoupled, multi-package monorepo organized around the **Single Runtime Core** and **Zero-Trust Content Model** principles:

```mermaid
flowchart TD
    subgraph Studio ["apps/editor (Web Editor)"]
        Monaco["Monaco VNS Editor"]
        CompilerWorker["Compiler Worker"]
        Store["Zustand Stores & Repo"]
        BridgeHost["PreviewBridge (Host)"]
        Monaco --> CompilerWorker
        CompilerWorker --> Store
        Store --> BridgeHost
    end

    subgraph SandboxedRuntime ["apps/runtime-player (pop-out preview / standalone game)"]
        BridgeClient["PreviewBridge (Client)"]
        Kernel["VNRuntimeKernel"]
        VM["@vn-engine/core-vm"]
        Renderer["@vn-engine/renderer (PixiJS)"]
        Audio["@vn-engine/audio (Howler)"]
        PreactUI["Preact HUD & Modals"]

        BridgeClient --> Kernel
        Kernel --> VM
        Kernel --> Renderer
        Kernel --> Audio
        Kernel --> PreactUI
    end

    subgraph Packages ["packages/*"]
        Types["@vn-engine/shared-types"]
        Compiler["@vn-engine/dsl-compiler"]
        VM
        Renderer
        Audio
        Compiler --> Types
        VM --> Types
        Renderer --> Types
        Audio --> Types
    end

    BridgeHost -- "postMessage (Compiled IR + Assets)" --> BridgeClient
    BridgeClient -- "postMessage (State + Diagnostics)" --> BridgeHost
```

---

## Local Interface & Invariants

- `eslint.config.mjs`: Repository-level ESLint flat configuration file enforcing TypeScript strict rules, React hooks rules, and project formatting across all packages and applications.

---

## Subdirectories & System Boundaries

- `apps`: [./apps/README.md](./apps/README.md) - Application implementations including the Web Studio Editor (`apps/editor`) and standalone Runtime Player (`apps/runtime-player`).
- `packages`: [./packages/README.md](./packages/README.md) - Reusable engine packages: shared contracts (`shared-types`), compilation pipeline (`dsl-compiler`), headless bytecode VM (`core-vm`), hardware 2D renderer (`renderer`), and multi-channel audio (`audio`).
- `db`: [./db/README.md](./db/README.md) - PostgreSQL schema for a future cloud backend. Not used by the applications yet.

---

## Global Invariants

1. **Single Runtime Core**: The core execution engine (`core-vm`, `renderer`, `audio`) is singular and behaves identically in the editor preview and the standalone web player.
2. **Zero-Trust Content Model**: All user scripts, expressions, and UI definitions are treated as untrusted. Dynamic evaluation (`eval()`, `new Function()`) is strictly prohibited; all expressions execute through AST-evaluated sandboxes (`SandboxEvaluator`).
3. **Decoupled Compiler & VM**: The `VisualNovelVM` consumes only pre-compiled `Instruction[]` bytecode arrays and never parses raw `.vns` text strings.
4. **Strict Architecture Boundaries**:
   - `shared-types` imports zero workspace packages.
   - `core-vm` is pure TypeScript and never accesses DOM, browser `window`, or PixiJS elements.
   - `renderer` consumes VM render commands without mutating VM internal state.
5. **Clean Monochrome Iconography**: All user-facing UI components strictly use monochrome vector SVGs (`currentColor`), avoiding OS emojis and inline SVGs.

---

## Global Side Effects

- **Web Storage & Database**: Manages game saves and seen dialogue in browser `localStorage` / `MemoryStorage`, and local projects and asset blobs in IndexedDB.
- **Hardware Acceleration**: Allocates WebGL/WebGPU graphics contexts via PixiJS and Web Audio contexts via Howler.js.
- **Worker Execution**: Offloads `.vns` lexing and compilation to Web Workers with a watchdog guard (10000ms on the first compile of a fresh worker, 2000ms on subsequent compiles).
- **Cross-Frame Communication**: The editor talks to the player preview window via origin-checked `postMessage`.

---

## System Verification

- Run all monorepo tests:
  ```bash
  pnpm test
  ```
- Run smoke test:
  ```bash
  pnpm test:smoke
  ```
- Run TypeScript typecheck:
  ```bash
  pnpm typecheck
  ```
- Run package-specific test:
  ```bash
  pnpm --filter <package-name> test
  ```

---

## 🚀 Hướng Dẫn Cài Đặt & Khởi Chạy

### Yêu Cầu Môi Trường

- **Node.js**: Phiên bản `>= 20.0.0` (Khuyến nghị: Node.js 22 LTS hoặc 25).
- **pnpm**: Phiên bản `12.x` (hoặc tối thiểu `9.x`).

### 1. Clone Repository

```bash
git clone https://github.com/agutyauno/vn_engine_web.git
cd vn_engine_web
```

### 2. Cài Đặt Dependencies

Sử dụng `pnpm` để cài đặt gói cho toàn bộ workspace:

```bash
pnpm install
```

### 3. Biên Dịch Các Packages Nội Bộ

Build toàn bộ packages và hai ứng dụng (editor build kèm runtime player để Export → Web):

```bash
pnpm build
```

### 4. Khởi Chạy Môi Trường Phát Triển (Development)

Bạn có thể chạy riêng từng ứng dụng hoặc chạy song song:

- **Editor + Runtime Player song song** (editor ở cổng `3001`, cần player ở `3000` để chạy thử):

  ```bash
  pnpm dev
  ```

  Truy cập: [http://localhost:3001](http://localhost:3001)

- **Khởi chạy Standalone Runtime Player** (cổng mặc định `3000`):
  ```bash
  pnpm dev:player
  ```
  Truy cập: [http://localhost:3000](http://localhost:3000)

> **Biến môi trường tuỳ chọn cho Live Preview:** `VITE_PREVIEW_URL` ở `apps/editor` (mặc định `http://localhost:3000`) và `VITE_EDITOR_ORIGIN` ở `apps/runtime-player` (mặc định `http://localhost:3001`).

---

## 🛠️ Danh Mục Lệnh Thường Dùng (Scripts)

| Lệnh                | Mô tả chức năng                                                        |
| ------------------- | ---------------------------------------------------------------------- |
| `pnpm build`        | Biên dịch toàn bộ các gói thư viện và build production bundle cho apps |
| `pnpm test`         | Chạy toàn bộ kiểm thử tự động với Vitest                               |
| `pnpm test:smoke`   | Chạy Headless Smoke Test cho luồng chạy game hoàn chỉnh                |
| `pnpm typecheck`    | Kiểm tra lỗi kiểu TypeScript (`tsc --noEmit`) trên toàn bộ monorepo    |
| `pnpm lint`         | Quét kiểm tra quy chuẩn mã nguồn bằng ESLint                           |
| `pnpm format`       | Tự động định dạng toàn bộ mã nguồn theo chuẩn Prettier                 |
| `pnpm format:check` | Kiểm tra tính tuân thủ định dạng mã nguồn (dùng trong CI)              |

---

## 📝 Ví Dụ Kịch Bản VNS Mẫu

Dưới đây là một đoạn kịch bản `.vns` thể hiện các tính năng tiêu biểu:

```vns
# Biến global khai báo ở cấp file
define player_name = "Khang"
define gold = 150000
define trust_score = 0

scene prologue ui: "default" {
    background bg_corridor(scale: 1.1, transition: "zoom", duration: 1.0s)
    play music "bgm_mystery" volume: 0.6 loop: true fade_in: 1.0s
    play sound "sfx_door_creak" volume: 0.8

    narrator: "Hoàng hôn buông xuống dãy hành lang vắng lặng."

    show alice.serious(position: "left", flipX: true, duration: 0.4s)
    "???": "{speed:slow}Này... {pause:0.6s}Cậu đang làm gì ở trước cửa phòng Hội học sinh?{speed:normal}"

    choice {
        "Tôi thấy cửa mở nên tò mò nhìn thử": goto .explain_curious
        "Tôi chỉ đi ngang qua thôi": goto .explain_passby
    }

    scene .explain_curious {
        ~ trust_score = 20
        show alice.happy(position: "center", scale: 1.2, transition: "hop", duration: 0.5s)
        wait 0.5s
        "Alice": "Chào {player_name}! Điểm tin cậy của bạn là {color:#38bdf8}{trust_score}%{/color}."
        "Alice": "Số tiền bạn đang mang theo: {gold:comma} vàng."
        goto chapter1_investigation
    }

    scene .explain_passby {
        show alice.surprised(rotate: -10, transition: "shake", easing: "elastic", duration: 0.5s)
        "???": "Đáng ngờ thật đấy. Tạm biệt!"
        end
    }
}

scene chapter1_investigation {
    narrator: "Cuộc điều tra chính thức bắt đầu..."
}
```

---

## 🤝 Quy Trình Đóng Góp (Contributing)

1. Fork repository và tạo nhánh mới (`git checkout -b feature/tinh-nang-moi`).
2. Viết mã nguồn và bổ sung unit test tương ứng trong thư mục `tests/`.
3. Kiểm tra tính toàn vẹn của mã nguồn trước khi tạo Pull Request:
   ```bash
   pnpm format:check
   pnpm lint
   pnpm typecheck
   pnpm test
   ```
4. Commit thay đổi và gửi Pull Request về nhánh `main`.

---

## 📄 Bản Quyền

Dự án chưa kèm file giấy phép (`LICENSE`).
