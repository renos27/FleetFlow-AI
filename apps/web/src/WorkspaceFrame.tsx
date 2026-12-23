import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { ChevronRight, LogOut, Menu, X } from "lucide-react";
import { FleetMark } from "./FleetVisuals";

export type NavItem = {
  id: string;
  label: string;
  icon: ReactNode;
  count?: number;
};

export default function WorkspaceFrame({
  children,
  items,
  active,
  navigate,
  name,
  role,
  header,
  accountAction,
  profile,
  preview = false,
}: {
  children: ReactNode;
  items: NavItem[];
  active: string;
  navigate: (id: string) => void;
  name: string;
  role: string;
  header?: ReactNode;
  accountAction?: () => void;
  profile?:string;
  preview?: boolean;
}) {
  const tabs:Record<string,string[][]>={
    customer:[['overview','Đặt xe'],['journal','Hành trình'],['notifications','Thông báo']],
    driver:[['overview','Chuyến xe'],['routes','Đổi tuyến'],['journal','Lịch xe'],['notifications','Thông báo']],
    dispatcher:[['overview','Tổng quan'],['requests','Ghép xe'],['journal','Bản đồ'],['routes','Đổi tuyến']],
    manager:[['overview','Hiệu suất'],['reports','Báo cáo'],['journal','Đội xe'],['routes','Đổi tuyến']],
  };
  const links=tabs[profile||''];
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
    const previous = document.body.style.overflow;
    if (open) document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);
  useEffect(() => {
    setOpen(false);
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [active]);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 1100px)");
    const closeOnDesktop = () => {
      if (query.matches) setOpen(false);
    };
    query.addEventListener("change", closeOnDesktop);
    return () => query.removeEventListener("change", closeOnDesktop);
  }, []);
  function close() {
    setOpen(false);
    menu.current?.focus();
  }
  function navigation(mobile: boolean) {
    return (
      <>
        <div className="ff-brand-row">
          <a
            className="ff-brand"
            href={preview ? "?design=dispatcher" : "/"}
            aria-label="FleetFlow, tổng quan"
            onClick={(e) => {
              e.preventDefault();
              navigate(items[0].id);
              close();
            }}
          >
            <FleetMark />
          </a>
          {mobile && (
            <button className="ff-icon" onClick={close} aria-label="Đóng menu">
              <X size={20} />
            </button>
          )}
        </div>
        <div
          className="ff-nav-scroll"
          tabIndex={0}
          role="region"
          aria-label="Menu chức năng, cuộn để xem thêm"
        >
          <div className="ff-workspace">
            <span className="ff-workspace-dot" />
            <div>
              <strong>Vận tải FleetFlow</strong>
              <span>
                {preview ? "Không gian thiết kế" : role}
              </span>
            </div>
          </div>
          <p className="ff-nav-label">Không gian làm việc</p>
          <nav aria-label={mobile ? "Menu trên điện thoại" : "Menu chính"}>
            {items.map((item) => (
              <button
                key={item.id}
                className={active === item.id ? "is-active" : ""}
                aria-current={active === item.id ? "page" : undefined}
                onClick={() => {
                  navigate(item.id);
                  if (mobile) close();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.count !== undefined && item.count > 0 && (
                  <b>{item.count}</b>
                )}
              </button>
            ))}
          </nav>
          <div className="ff-nav-note">
            <span className="ff-kicker">
              {preview ? "Quy trình đã chốt" : "Dữ liệu vận hành"}
            </span>
            <p>
              {preview
                ? "Ghép đúng tuyến. Đủ sức chứa. Có người xét duyệt."
                : "Quyền thao tác theo tài khoản đang đăng nhập."}
            </p>
            {preview && (
              <a href="/">
                Về ứng dụng hiện tại <ChevronRight size={14} />
              </a>
            )}
          </div>
        </div>
        <div className="ff-account">
          <span className="ff-avatar">
            {role === "Giám đốc"
              ? "GĐ"
              : role === "Điều phối viên"
                ? "ĐP"
                : role === "Tài xế"
                  ? "TX"
                  : role === "Quản trị kỹ thuật"
                    ? "QT"
                    : "KH"}
          </span>
          <div>
            <strong>{name}</strong>
            <span>{role}</span>
          </div>
          {accountAction && (
            <button
              className="ff-icon"
              onClick={accountAction}
              aria-label="Đăng xuất"
            >
              <LogOut size={17} />
            </button>
          )}
        </div>
      </>
    );
  }
  return (
    <div data-profile={profile} className={`ff-frame${preview ? " ff-preview" : " ff-live"}`}>
      <a href="#workspace-main" className="ff-skip">
        Đến nội dung chính
      </a>
      {links&&<nav className="rh-tabs" aria-label="Truy cập nhanh">
        {links.map(([id,label])=>{
          const item=items.find(i=>i.id===id);
          return item&&<button key={id} aria-current={active===id?'page':undefined} onClick={()=>active===id?window.scrollTo(0,0):navigate(id)}>
            {item.icon}<span>{label}</span>{!!item.count&&<b>{item.count>99?'99+':item.count}</b>}
          </button>
        })}
        <button onClick={()=>setOpen(true)} aria-expanded={open} aria-current={!links.some(([id])=>id===active)?'page':undefined}><Menu size={19}/>Thêm</button>
      </nav>}
      <aside className="ff-sidebar">{navigation(false)}</aside>
      <dialog
        className="ff-mobile-nav"
        ref={dialog}
        aria-label="Menu chức năng"
        onCancel={close}
        onClick={(e) => {
          if (e.target === dialog.current) close();
        }}
      >
        <div className="ff-mobile-nav-inner">{navigation(true)}</div>
      </dialog>
      <div className="ff-body">
        <header className="ff-topbar">
          <div className="ff-crumb">
            <button
              ref={menu}
              className="ff-icon ff-menu-toggle"
              onClick={() => setOpen(true)}
              aria-label="Mở menu"
              aria-expanded={open}
            >
              <Menu size={21} />
            </button>
            <span>Không gian làm việc</span>
            <ChevronRight size={14} />
            <strong>{items.find((item) => item.id === active)?.label}</strong>
          </div>
          <div className="ff-header-actions">{header}</div>
        </header>
        <div className="ff-sheet" id="workspace-main" tabIndex={-1}>
          {children}
        </div>
      </div>
    </div>
  );
}
