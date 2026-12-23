import hashlib
import hmac
import secrets
import os
from datetime import datetime, timedelta, timezone
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session
from .database import get_db
from .models import LoginSession, User

COOKIE = 'fleetflow_session'
def password_hash(password: str) -> str:
    salt = secrets.token_hex(16)
    value = hashlib.pbkdf2_hmac('sha256', password.encode(), salt.encode(), 600_000).hex()
    return f'{salt}:{value}'

def verify_password(password: str, saved: str) -> bool:
    salt, expected = saved.split(':')
    value = hashlib.pbkdf2_hmac('sha256', password.encode(), salt.encode(), 600_000).hex()
    return hmac.compare_digest(value, expected)

def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    raw = request.cookies.get(COOKIE, '')
    session = db.get(LoginSession, hashlib.sha256(raw.encode()).hexdigest()) if raw else None
    if not session or datetime.fromisoformat(session.expires_at) <= datetime.now(timezone.utc):
        raise HTTPException(401, 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.')
    user = db.get(User, session.user_id)
    if not user or not user.active: raise HTTPException(401, 'Tài khoản không tồn tại hoặc đã khóa.')
    return user

def dispatcher(user: User = Depends(current_user)):
    if user.role != 'dispatcher': raise HTTPException(403, 'Chỉ điều phối được thực hiện thao tác này.')
    return user

def staff(user: User = Depends(current_user)):
    if user.role not in ('dispatcher','manager'): raise HTTPException(403, 'Chỉ điều phối hoặc giám đốc được xem dữ liệu quản trị.')
    return user

def driver_user(user: User = Depends(current_user)):
    if user.role != 'driver' or not user.driver_id: raise HTTPException(403, 'Chỉ tài xế đã liên kết hồ sơ được thực hiện thao tác này.')
    return user

def open_session(user: User, response: Response, db: Session):
    token = secrets.token_urlsafe(32)
    db.add(LoginSession(token_hash=hashlib.sha256(token.encode()).hexdigest(), user_id=user.id,
                        expires_at=(datetime.now(timezone.utc) + timedelta(hours=8)).isoformat()))
    db.commit()
    response.set_cookie(COOKIE, token, httponly=True, samesite='strict', max_age=8*3600, secure=os.getenv('FLEETFLOW_COOKIE_SECURE','0')=='1')
