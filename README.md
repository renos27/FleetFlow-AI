# FleetFlow | Điều phối xe khách và xe tải

Đồ án Phân tích và thiết kế hệ thống thông tin · Nhóm 5 · Bùi Nhật Minh và Kiều Thành Đức

FleetFlow tìm xe có thể đón khách hoặc nhận hàng dọc tuyến. Hệ thống kiểm tra lịch, thứ tự điểm dừng, ghế, tải trọng và thể tích trên từng chặng. Điều phối viên chọn xe và duyệt phân công. Qwen có thể giải thích đề xuất khi kết nối Ollama.

- [Bộ dữ liệu mô phỏng và hướng dẫn đọc](dataset/)
- [Đối chiếu yêu cầu với chuyến xe](dataset/matching_results.csv)
- [API FastAPI](apps/api/app/) và [giao diện React](apps/web/src/)

## Chạy thử cục bộ trên Windows

Dùng Python 3.12 và Node.js 22. Từ thư mục gốc, mở PowerShell và tạo dữ liệu thử trên SQLite mới. Chọn mật khẩu riêng chỉ dùng cho bản thử.

```powershell
cd apps/api
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:FLEETFLOW_DEMO_PASSWORD = Read-Host 'Mat khau demo rieng'
.\.venv\Scripts\python.exe -m app.seed
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Mở cửa sổ thứ hai từ thư mục gốc.

```powershell
cd apps/web
npm ci
npm run dev
```

Truy cập http://localhost:5173 bằng một trong các tài khoản mẫu `dieuphoi`, `giamdoc`, `khachhang`, `taixe`, `quantri`. Dữ liệu mẫu dùng ngày cố định. Khi thử trực tiếp hãy lập chuyến mới và tạo yêu cầu trong khung giờ hiện tại.

Bản nộp chỉ dùng để học tập trên máy cục bộ. Không đưa tài khoản mẫu lên Internet. Kho này không chứa cơ sở dữ liệu vận hành, cấu hình ngân hàng, khóa dịch vụ hay máy chủ Ollama. Bản đồ trực tuyến cần Internet. Dữ liệu hành chính trong ứng dụng lấy từ [API đơn vị hành chính](https://provinces.open-api.vn/).