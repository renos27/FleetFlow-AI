# Bộ dữ liệu giả lập FleetFlow

Tám tệp CSV UTF-8 tạo từ [dữ liệu mẫu](../apps/api/app/seed.py) trong SQLite tạm. Dùng để kiểm tra điều kiện ghép chuyến. Kịch bản độc lập với video demo, không chứa lịch sử GPS thật hoặc giao dịch thanh toán. Nhóm không dùng bộ này để huấn luyện Qwen.

| Tệp | Dòng | Nội dung |
|---|---:|---|
| vehicles.csv | 4 | Loại xe và sức chứa danh định |
| drivers.csv | 4 | Tài xế giả lập |
| locations.csv | 5 | Điểm dừng mẫu |
| trips.csv | 4 | Lịch chạy với vehicle_id và driver_id |
| trip_stops.csv | 16 | Điểm dừng theo trip_id và thứ tự seq |
| allocations.csv | 5 | Sức chứa đã dùng từ pickup_seq đến trước dropoff_seq |
| transport_requests.csv | 3 | Điểm đi, điểm đến, thời gian UTC+7 và nhu cầu |
| matching_results.csv | 12 | Mỗi cặp request_id và trip_id, kết quả từ [evaluate](../apps/api/app/matching.py) |

## Cách kiểm tra

Đối chiếu các cột kết thúc bằng _id với id của bảng tương ứng. Với từng chặng, lấy sức chứa trừ phần đã phân bổ rồi lấy giá trị nhỏ nhất trên đoạn yêu cầu. Các cột min_seats, min_kg, min_m3 tính theo ghế, kg và m³. eligible bằng 1 nếu đủ điều kiện, bằng 0 nếu bị loại với lý do trong reasons.

- r1 cần 5 ghế. t1 chỉ còn 2 ghế ở chặng ít chỗ nhất, t2 còn 6 ghế nên đáp ứng.
- r2 cần 200 kg và 2 m³. t3 còn 500 kg nhưng chỉ 1 m³ nên bị loại. t4 đáp ứng.
- r3 cần 2 ghế. Cả t1 và t2 đáp ứng.

Tổng cộng 4 trong 12 cặp đủ điều kiện. Đây là kết quả trước khi duyệt phân công.
[Tải Excel gồm trang tổng quan và 8 bảng dữ liệu](FleetFlow.xlsx?raw=true)
