from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import CheckConstraint, ForeignKey, Index, JSON, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from .database import Base

def uid(): return str(uuid4())
def now(): return datetime.now(timezone.utc).isoformat()

class User(Base):
    contact: Mapped[str] = mapped_column(default='')
    __tablename__ = 'users'
    __table_args__ = (Index('uq_user_driver', 'driver_id', unique=True),)
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    username: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    role: Mapped[str]
    password_hash: Mapped[str]
    active: Mapped[bool] = mapped_column(default=True)
    driver_id: Mapped[str | None] = mapped_column(ForeignKey('drivers.id'), nullable=True)

class LoginSession(Base):
    __tablename__ = 'login_sessions'
    token_hash: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey('users.id'))
    expires_at: Mapped[str]

class Driver(Base):
    __tablename__ = 'drivers'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    name: Mapped[str]
    phone: Mapped[str]
    active: Mapped[bool] = mapped_column(default=True)

class Location(Base):
    service_conditions: Mapped[str] = mapped_column(default='')
    verified: Mapped[bool] = mapped_column(default=False)
    passenger_allowed: Mapped[bool] = mapped_column(default=True)
    cargo_allowed: Mapped[bool] = mapped_column(default=True)
    __tablename__ = 'locations'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    code: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    latitude: Mapped[float | None] = mapped_column(nullable=True)
    longitude: Mapped[float | None] = mapped_column(nullable=True)
    address: Mapped[str] = mapped_column(default='')
    coordinate_source: Mapped[str] = mapped_column(default='')

class Vehicle(Base):
    __tablename__ = 'vehicles'
    __table_args__ = (CheckConstraint("(kind = 'passenger' AND seats > 0 AND kg = 0 AND m3 = 0) OR (kind = 'cargo' AND seats = 0 AND kg > 0 AND m3 > 0)", name='ck_vehicle_capacity'),)
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    plate: Mapped[str] = mapped_column(unique=True)
    name: Mapped[str]
    kind: Mapped[str]
    seats: Mapped[int] = mapped_column(default=0)
    kg: Mapped[float] = mapped_column(default=0)
    m3: Mapped[float] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(default='active')
    features: Mapped[list] = mapped_column(JSON, default=list)
    min_temp: Mapped[float | None] = mapped_column(nullable=True)
    max_temp: Mapped[float | None] = mapped_column(nullable=True)
    compartments: Mapped[list['CargoCompartment']] = relationship(cascade='all, delete-orphan')

class CargoCompartment(Base):
    __tablename__='cargo_compartments'
    __table_args__=(CheckConstraint('kg > 0 AND m3 > 0'),)
    id:Mapped[str]=mapped_column(primary_key=True,default=uid)
    vehicle_id:Mapped[str]=mapped_column(ForeignKey('vehicles.id'),index=True)
    name:Mapped[str]
    kg:Mapped[float]
    m3:Mapped[float]
    features:Mapped[list]=mapped_column(JSON,default=list)
    min_temp:Mapped[float|None]=mapped_column(nullable=True)
    max_temp:Mapped[float|None]=mapped_column(nullable=True)

class CargoRule(Base):
    __tablename__='cargo_rules'
    __table_args__=(UniqueConstraint('goods_a','goods_b'),)
    id:Mapped[str]=mapped_column(primary_key=True,default=uid)
    goods_a:Mapped[str]
    goods_b:Mapped[str]
    allowed:Mapped[bool]
    reason:Mapped[str]
    confirmed_by:Mapped[str]=mapped_column(ForeignKey('users.id'))

class Trip(Base):
    __tablename__ = 'trips'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    code: Mapped[str] = mapped_column(unique=True)
    vehicle_id: Mapped[str] = mapped_column(ForeignKey('vehicles.id'))
    driver_id: Mapped[str] = mapped_column(ForeignKey('drivers.id'))
    status: Mapped[str] = mapped_column(default='planned')
    current_seq: Mapped[int] = mapped_column(default=0)
    version: Mapped[int] = mapped_column(default=1)
    route_revision: Mapped[int] = mapped_column(default=1)
    seats: Mapped[int] = mapped_column(default=0)
    kg: Mapped[float] = mapped_column(default=0)
    m3: Mapped[float] = mapped_column(default=0)
    updated_at: Mapped[str] = mapped_column(default=now)
    vehicle: Mapped[Vehicle] = relationship()
    driver: Mapped[Driver] = relationship()
    stops: Mapped[list['TripStop']] = relationship(order_by='TripStop.seq', cascade='all, delete-orphan')
    allocations: Mapped[list['Allocation']] = relationship(cascade='all, delete-orphan')

class TripStop(Base):
    departure: Mapped[str | None] = mapped_column(nullable=True)
    __tablename__ = 'trip_stops'
    __table_args__ = (UniqueConstraint('trip_id', 'seq'), UniqueConstraint('trip_id', 'location_id'))
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id'))
    location_id: Mapped[str] = mapped_column(ForeignKey('locations.id'))
    seq: Mapped[int]
    arrival: Mapped[str]
    location: Mapped[Location] = relationship()

class TransportRequest(Base):
    __tablename__ = 'transport_requests'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    code: Mapped[str] = mapped_column(unique=True)
    kind: Mapped[str]
    contact_name: Mapped[str]
    pickup_id: Mapped[str] = mapped_column(ForeignKey('locations.id'))
    dropoff_id: Mapped[str] = mapped_column(ForeignKey('locations.id'))
    pickup_earliest: Mapped[str]
    pickup_latest: Mapped[str]
    delivery_latest: Mapped[str]
    seats: Mapped[int] = mapped_column(default=0)
    kg: Mapped[float] = mapped_column(default=0)
    m3: Mapped[float] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(default='pending')
    version: Mapped[int] = mapped_column(default=1)
    note: Mapped[str] = mapped_column(default='')
    created_at: Mapped[str] = mapped_column(default=now)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey('users.id'), nullable=True, index=True)
    goods: Mapped[list] = mapped_column(JSON, default=list)
    min_temp: Mapped[float | None] = mapped_column(nullable=True)
    max_temp: Mapped[float | None] = mapped_column(nullable=True)
    decision_note: Mapped[str] = mapped_column(default='')
    pickup_address: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    dropoff_address: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    pickup: Mapped[Location] = relationship(foreign_keys=[pickup_id])
    dropoff: Mapped[Location] = relationship(foreign_keys=[dropoff_id])

class Allocation(Base):
    """Capacity reservation on a half-open range of route segments."""
    __tablename__ = 'allocations'
    __table_args__ = (CheckConstraint('pickup_seq < dropoff_seq'), CheckConstraint('seats >= 0 AND kg >= 0 AND m3 >= 0'), Index('uq_allocation_request', 'request_id', unique=True))
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id'))
    pickup_seq: Mapped[int]
    dropoff_seq: Mapped[int]
    seats: Mapped[int] = mapped_column(default=0)
    kg: Mapped[float] = mapped_column(default=0)
    m3: Mapped[float] = mapped_column(default=0)
    status: Mapped[str] = mapped_column(default='assigned')
    request_id: Mapped[str | None] = mapped_column(ForeignKey('transport_requests.id'), nullable=True)
    approved_by: Mapped[str | None] = mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[str] = mapped_column(default=now)
    request: Mapped[TransportRequest | None] = relationship()
    compartment_id: Mapped[str|None]=mapped_column(ForeignKey('cargo_compartments.id'),nullable=True)

class Notification(Base):
    __tablename__ = 'notifications'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    user_id: Mapped[str] = mapped_column(ForeignKey('users.id'), index=True)
    title: Mapped[str]
    message: Mapped[str]
    entity_id: Mapped[str]
    read: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[str] = mapped_column(default=now)

class AssignmentHistory(Base):
    __tablename__ = 'assignment_history'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    request_id: Mapped[str] = mapped_column(ForeignKey('transport_requests.id'), index=True)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id'))
    snapshot: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[str] = mapped_column(default=now)

class Setting(Base):
    __tablename__ = 'settings'
    key: Mapped[str] = mapped_column(primary_key=True)
    value: Mapped[str]

class AuditLog(Base):
    __tablename__ = 'audit_logs'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    actor_id: Mapped[str] = mapped_column(ForeignKey('users.id'))
    action: Mapped[str]
    entity_id: Mapped[str]
    created_at: Mapped[str] = mapped_column(default=now)
    details: Mapped[dict] = mapped_column(JSON, default=dict)

class RouteProposal(Base):
    __tablename__ = 'route_proposals'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id'), index=True)
    driver_user_id: Mapped[str] = mapped_column(ForeignKey('users.id'))
    reason: Mapped[str]
    old_route: Mapped[list] = mapped_column(JSON)
    new_route: Mapped[list] = mapped_column(JSON)
    base_revision: Mapped[int]
    status: Mapped[str] = mapped_column(default='pending')
    version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[str] = mapped_column(default=now)
    decided_at: Mapped[str | None] = mapped_column(nullable=True)
    decided_by: Mapped[str | None] = mapped_column(ForeignKey('users.id'), nullable=True)
    decision_note: Mapped[str] = mapped_column(default='')
    approval_plan: Mapped[dict] = mapped_column(JSON, default=dict)

class RouteVersion(Base):
    __tablename__ = 'route_versions'
    __table_args__ = (UniqueConstraint('trip_id','revision'),)
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id'), index=True)
    revision: Mapped[int]
    route: Mapped[list] = mapped_column(JSON)
    proposal_id: Mapped[str | None] = mapped_column(ForeignKey('route_proposals.id'), nullable=True)
    actor_id: Mapped[str | None] = mapped_column(ForeignKey('users.id'), nullable=True)
    created_at: Mapped[str] = mapped_column(default=now)

class PickupChange(Base):
    __tablename__ = 'pickup_changes'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    request_id: Mapped[str] = mapped_column(ForeignKey('transport_requests.id'), index=True)
    proposal_id: Mapped[str] = mapped_column(ForeignKey('route_proposals.id'))
    old_pickup_id: Mapped[str] = mapped_column(ForeignKey('locations.id'))
    old_earliest: Mapped[str]
    old_latest: Mapped[str]
    new_pickup_id: Mapped[str] = mapped_column(ForeignKey('locations.id'))
    new_time: Mapped[str]
    status: Mapped[str] = mapped_column(default='pending')
    version: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[str] = mapped_column(default=now)
    decided_at: Mapped[str | None] = mapped_column(nullable=True)
    decided_by: Mapped[str | None] = mapped_column(ForeignKey('users.id'), nullable=True)

class TripProgress(Base):
    observed_at: Mapped[str | None] = mapped_column(nullable=True)
    __tablename__ = 'trip_progress'
    id: Mapped[str] = mapped_column(primary_key=True, default=uid)
    trip_id: Mapped[str] = mapped_column(ForeignKey('trips.id'), index=True)
    actor_id: Mapped[str] = mapped_column(ForeignKey('users.id'))
    seq: Mapped[int]
    status: Mapped[str]
    note: Mapped[str] = mapped_column(default='')
    created_at: Mapped[str] = mapped_column(default=now)

class Tariff(Base):
    __tablename__='tariffs'
    __table_args__=(UniqueConstraint('origin_id','destination_id','kind'),)
    id: Mapped[str]=mapped_column(primary_key=True,default=uid)
    origin_id: Mapped[str]=mapped_column(ForeignKey('locations.id'))
    destination_id: Mapped[str]=mapped_column(ForeignKey('locations.id'))
    kind: Mapped[str]
    seat_price: Mapped[int]=mapped_column(default=0)
    kg_price: Mapped[int]=mapped_column(default=0)
    m3_price: Mapped[int]=mapped_column(default=0)
    minimum: Mapped[int]=mapped_column(default=0)
    active: Mapped[bool]=mapped_column(default=True)
    version: Mapped[int]=mapped_column(default=1)
    updated_at: Mapped[str]=mapped_column(default=now)

class Invoice(Base):
    __tablename__='invoices'
    id: Mapped[str]=mapped_column(primary_key=True,default=uid)
    request_id: Mapped[str]=mapped_column(ForeignKey('transport_requests.id'),unique=True)
    code: Mapped[str]=mapped_column(unique=True)
    amount: Mapped[int]
    status: Mapped[str]=mapped_column(default='pending')
    fare_snapshot: Mapped[dict]=mapped_column(JSON)
    bank_snapshot: Mapped[dict]=mapped_column(JSON)
    paid_amount: Mapped[int]=mapped_column(default=0)
    version: Mapped[int]=mapped_column(default=1)
    created_at: Mapped[str]=mapped_column(default=now)
    paid_at: Mapped[str | None]=mapped_column(nullable=True)

class PaymentReceipt(Base):
    __tablename__='payment_receipts'
    id: Mapped[str]=mapped_column(primary_key=True,default=uid)
    provider: Mapped[str]
    transaction_id: Mapped[str]
    invoice_id: Mapped[str | None]=mapped_column(ForeignKey('invoices.id'),nullable=True,index=True)
    amount: Mapped[int]
    status: Mapped[str]
    reference: Mapped[str]
    payload_hash: Mapped[str]
    created_at: Mapped[str]=mapped_column(default=now)
    __table_args__=(UniqueConstraint('provider','transaction_id'),UniqueConstraint('provider','reference'))

class TrackingSession(Base):
    __tablename__='tracking_sessions'
    token_hash: Mapped[str]=mapped_column(primary_key=True)
    trip_id: Mapped[str]=mapped_column(ForeignKey('trips.id'),index=True)
    created_by: Mapped[str]=mapped_column(ForeignKey('users.id'))
    expires_at: Mapped[str]
    revoked: Mapped[bool]=mapped_column(default=False)

class VehiclePosition(Base):
    source: Mapped[str] = mapped_column(default='phone_gps')
    __tablename__='vehicle_positions'
    trip_id: Mapped[str]=mapped_column(ForeignKey('trips.id'),primary_key=True)
    latitude: Mapped[float]
    longitude: Mapped[float]
    accuracy: Mapped[float]
    observed_at: Mapped[str]
    received_at: Mapped[str]=mapped_column(default=now)
    session_hash: Mapped[str]=mapped_column(ForeignKey('tracking_sessions.token_hash'))
