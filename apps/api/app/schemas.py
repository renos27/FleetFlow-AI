from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator

class Input(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, allow_inf_nan=False)

class LoginInput(Input):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=128)

class VehicleInput(Input):
    plate: str = Field(min_length=5, max_length=20, pattern=r'^[A-Za-z0-9.\-]+$')
    name: str = Field(min_length=2, max_length=80)
    kind: Literal['passenger', 'cargo']
    seats: int = Field(default=0, ge=0, le=100, strict=True)
    kg: float = Field(default=0, ge=0, le=100000)
    m3: float = Field(default=0, ge=0, le=200)
    features: list[Literal['frozen', 'fragile','ventilated']] = Field(default_factory=list, max_length=4)
    min_temp: float | None = Field(default=None, ge=-40, le=40)
    max_temp: float | None = Field(default=None, ge=-40, le=40)
    @model_validator(mode='after')
    def capacities(self):
        if self.kind == 'passenger' and (self.seats <= 0 or self.kg or self.m3):
            raise ValueError('Xe khách cần số ghế dương; không nhập kg/m³.')
        if self.kind == 'cargo' and (self.seats or self.kg <= 0 or self.m3 <= 0):
            raise ValueError('Xe tải cần cả kg và m³ dương; không nhập ghế.')
        if self.kind == 'passenger' and (self.features or self.min_temp is not None or self.max_temp is not None):
            raise ValueError('Thuộc tính bảo quản chỉ dùng cho xe tải.')
        validate_temperature(self.min_temp, self.max_temp, 'frozen' in self.features)
        return self

def validate_temperature(low, high, required=False):
    if (low is None) != (high is None) or (required and low is None):
        raise ValueError('Cần nhập đầy đủ nhiệt độ thấp nhất và cao nhất.')
    if low is not None and low > high:
        raise ValueError('Nhiệt độ thấp nhất không được lớn hơn cao nhất.')

class CapabilitiesInput(Input):
    features: list[Literal['frozen', 'fragile','ventilated']] = Field(default_factory=list, max_length=4)
    min_temp: float | None = Field(default=None, ge=-40, le=40)
    max_temp: float | None = Field(default=None, ge=-40, le=40)
    @model_validator(mode='after')
    def valid(self):
        validate_temperature(self.min_temp, self.max_temp, 'frozen' in self.features)
        if self.min_temp is not None and 'frozen' not in self.features:
            raise ValueError('Chọn khoang lạnh khi khai báo dải nhiệt độ.')
        return self

class DriverInput(Input):
    name: str = Field(min_length=2, max_length=80)
    phone: str = Field(min_length=8, max_length=20, pattern=r'^[0-9+ -]+$')

class LocationInput(Input):
    service_conditions:str=Field(default='',max_length=600)
    verified:bool=False
    passenger_allowed:bool=True
    cargo_allowed:bool=True
    code: str = Field(min_length=2, max_length=12, pattern=r'^[A-Z0-9_]+$')
    name: str = Field(min_length=2, max_length=80)
    latitude: float | None = Field(default=None,ge=-90,le=90)
    longitude: float | None = Field(default=None,ge=-180,le=180)
    address: str = Field(default='',max_length=250)
    @model_validator(mode='after')
    def coordinate_pair(self):
        if (self.latitude is None)!=(self.longitude is None):raise ValueError('Nhập cả vĩ độ và kinh độ.')
        if self.verified and (self.latitude is None or len(self.service_conditions)<3):raise ValueError('Xác minh điểm cần tọa độ và mô tả điều kiện dừng/tiếp cận.')
        return self

class PreciseAddress(Input):
    province_code:int
    ward_code:int
    street:str=Field(min_length=3,max_length=200)
    latitude:float=Field(ge=6,le=24)
    longitude:float=Field(ge=101,le=118)
    source:Literal['pin','search']='pin'
    @model_validator(mode='after')
    def valid(self):
        from .addresses import validate_division
        validate_division(self.province_code,self.ward_code)
        return self

class RequestInput(Input):
    kind: Literal['passenger', 'cargo']
    contact_name: str = Field(min_length=2, max_length=80)
    pickup_id: str = Field(min_length=1)
    dropoff_id: str = Field(min_length=1)
    pickup_earliest: datetime
    pickup_latest: datetime
    delivery_latest: datetime
    seats: int = Field(default=0, ge=0, le=100, strict=True)
    kg: float = Field(default=0, ge=0, le=100000)
    m3: float = Field(default=0, ge=0, le=200)
    note: str = Field(default='', max_length=500)
    pickup_address:PreciseAddress|None=None
    dropoff_address:PreciseAddress|None=None
    goods: list[Literal['frozen', 'fruit', 'fragile','ventilated']] = Field(default_factory=list, max_length=4)
    min_temp: float | None = Field(default=None, ge=-40, le=40)
    max_temp: float | None = Field(default=None, ge=-40, le=40)
    @model_validator(mode='after')
    def validate_request(self):
        VehicleInput(plate='VALID-01', name='Capacity', kind=self.kind, seats=self.seats, kg=self.kg, m3=self.m3)
        if self.pickup_id == self.dropoff_id: raise ValueError('Điểm đón và điểm trả phải khác nhau.')
        for value in (self.pickup_earliest, self.pickup_latest, self.delivery_latest):
            if value.utcoffset() is None: raise ValueError('Ngày giờ phải có múi giờ, ví dụ +07:00.')
        if not self.pickup_earliest <= self.pickup_latest <= self.delivery_latest:
            raise ValueError('Thứ tự thời gian đón/trả không hợp lệ.')
        if self.kind == 'passenger' and (self.goods or self.min_temp is not None or self.max_temp is not None):
            raise ValueError('Yêu cầu hành khách không có thuộc tính hàng hóa.')
        validate_temperature(self.min_temp, self.max_temp, 'frozen' in self.goods)
        return self

class VersionInput(Input):
    request_version: int = Field(ge=1)

class AssignInput(VersionInput):
    ai_analysis_id: str | None = Field(default=None,max_length=80)
    spatial_acknowledged: bool = False
    trip_id: str = Field(min_length=1)
    trip_version: int = Field(ge=1)
    note: str = Field(default='', max_length=500)
    manual: bool = False
    @model_validator(mode='after')
    def manual_reason(self):
        if self.manual and len(self.note)<2:raise ValueError('Nhập lý do khi chọn phương án thủ công.')
        return self

class RequestDecision(VersionInput):
    note: str = Field(min_length=2, max_length=500)

class StopInput(Input):
    departure: datetime | None = None
    location_id: str = Field(min_length=1)
    arrival: datetime
    @model_validator(mode='after')
    def timezone_required(self):
        if self.arrival.utcoffset() is None: raise ValueError('Ngày giờ điểm dừng phải có múi giờ.')
        if self.departure and (self.departure.utcoffset() is None or self.departure<self.arrival):raise ValueError('Giờ rời phải có múi giờ và không trước giờ đến.')
        return self

class TripInput(Input):
    ready_only: bool = False
    code: str = Field(min_length=3, max_length=30, pattern=r'^[A-Za-z0-9_-]+$')
    vehicle_id: str = Field(min_length=1)
    driver_id: str = Field(min_length=1)
    stops: list[StopInput] = Field(min_length=2, max_length=24)

class RouteInput(Input):
    incident_segment:str=Field(min_length=3,max_length=200)
    incident_observed_at:datetime
    @model_validator(mode='after')
    def incident_time(self):
        from datetime import timezone
        if self.incident_observed_at.utcoffset() is None or (self.incident_observed_at-datetime.now(timezone.utc)).total_seconds()>30:raise ValueError('Thời điểm báo sự cố cần múi giờ và không ở tương lai.')
        return self
    trip_version: int = Field(ge=1)
    reason: str = Field(min_length=10, max_length=600)
    stops: list[StopInput] = Field(min_length=2, max_length=24)

class RouteDecisionInput(Input):
    spatial_acknowledged:bool=False
    ai_analysis_id:str|None=Field(default=None,max_length=80)
    proposal_version: int = Field(ge=1)
    trip_version: int = Field(ge=1)
    approve: bool
    note: str = Field(default='', max_length=600)
    pickup_changes: dict[str, str] = Field(default_factory=dict)
    @model_validator(mode='after')
    def refusal_reason(self):
        if not self.approve and len(self.note)<2: raise ValueError('Nhập lý do từ chối để tài xế biết kết quả.')
        return self

class PickupDecisionInput(Input):
    request_version: int = Field(ge=1)
    change_version: int = Field(ge=1)
    accept: bool

class ProgressInput(Input):
    trip_version: int = Field(ge=1)
    current_seq: int = Field(ge=1, le=24)
    status: Literal['in_progress', 'completed'] = 'in_progress'
    note: str = Field(default='', max_length=500)

class StopEventInput(Input):
    trip_version:int=Field(ge=1)
    seq:int=Field(ge=1,le=24)
    event:Literal['arrival','departure']
    observed_at:datetime|None=None
    note:str=Field(default='',max_length=500)
    @model_validator(mode='after')
    def valid(self):
        from datetime import timezone
        if self.observed_at and (self.observed_at.utcoffset() is None or (self.observed_at-datetime.now(timezone.utc)).total_seconds()>30):raise ValueError('Giờ thực tế cần múi giờ và không ở tương lai.')
        return self
