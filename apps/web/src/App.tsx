import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Sun, Moon, Pause, Play, ArrowRight, Eye, EyeOff, UserRound, LockKeyhole, ContactRound } from "lucide-react";
import { api, post } from "./api";
import { FleetMark } from "./FleetVisuals";
import LoginLandscape from "./LoginLandscape";
import OperationsWorkspace from "./OperationsWorkspace";
import type { User } from "./types";

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [shift,setShift]=useState(false)
  const [scheme,setScheme]=useState(()=>{
    try {return localStorage.getItem('fleetflow.entry.theme')}catch{return null}
  })
  const [systemDark,setSystemDark]=useState(()=>matchMedia('(prefers-color-scheme: dark)').matches)
  const [paused,setPaused]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(()=>{
    const dark=matchMedia('(prefers-color-scheme: dark)')
    const motion=matchMedia('(prefers-reduced-motion: reduce)')
    const themeChanged=()=>{setShift(true);setSystemDark(dark.matches);setScheme(null);try{localStorage.removeItem('fleetflow.entry.theme')}catch{/* Private window */}}
    const motionChanged=()=>setPaused(motion.matches)
    dark.addEventListener('change',themeChanged)
    motion.addEventListener('change',motionChanged)
    return ()=>{dark.removeEventListener('change',themeChanged);motion.removeEventListener('change',motionChanged)}
  },[])
  const night=scheme===null?systemDark:scheme==='dark'
  function switchTheme(){
    const next=night?'light':'dark'
    setShift(true)
    setScheme(next)
    try{localStorage.setItem('fleetflow.entry.theme',next)}catch{/* Keep in memory */}
  }
  const [visible,setVisible]=useState(false);
  const [register, setRegister] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      onLogin(
        await post<User>(
          register ? "/auth/register" : "/auth/login",
          Object.fromEntries(new FormData(e.currentTarget)),
        ),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="entry" data-night={night} data-shift={shift} data-paused={paused}>
      <section className="entry-scene" aria-label="FleetFlow">
        <div className="entry-logo"><FleetMark/></div>
        <div className="scene-controls">
          <button type="button" onClick={()=>setPaused(!paused)} aria-label={paused?'Tiếp tục hoạt cảnh':'Tạm dừng hoạt cảnh'} title={paused?'Tiếp tục hoạt cảnh':'Tạm dừng hoạt cảnh'}>{paused?<Play size={17}/>:<Pause size={17}/>}</button>
          <button type="button" onClick={switchTheme} aria-label={night?'Chuyển sang nền sáng':'Chuyển sang nền tối'} title={night?'Chuyển sang nền sáng':'Chuyển sang nền tối'}>{night?<Sun size={20}/>:<Moon size={20}/>}</button>
        </div>
        <p>Mọi chuyến xe.<br/>Một nơi quản lý.</p>
        <LoginLandscape/>
      </section>
      <section className="entry-body">
       <div className="entry-panel">
        <h1>{register ? "Tạo tài khoản" : "Chào mừng trở lại"}</h1>
        <p>{register ? "Đăng ký để đặt xe, gửi hàng và theo dõi hành trình." : "Đăng nhập vào FleetFlow để tiếp tục."}</p>
        <form key={register?'new':'existing'} onSubmit={submit} aria-busy={busy}>
         {register && <>
          <label>Họ tên<span><UserRound/><input name="name" autoComplete="name" placeholder="Nhập họ và tên" minLength={2} maxLength={80} required/></span></label>
          <label>Email hoặc số điện thoại liên hệ<span><ContactRound/><input name="contact" minLength={5} maxLength={120} placeholder="Email hoặc số điện thoại" required/></span></label>
         </>}
         <label>Tên đăng nhập<span><UserRound/><input name="username" autoComplete="username" placeholder="Nhập tên đăng nhập" autoCapitalize="none" spellCheck={false} required maxLength={80}/></span></label>
         <div>
          <label htmlFor="entry-password">Mật khẩu</label>
          <div className="entry-password"><LockKeyhole/><input id="entry-password" type={visible?"text":"password"} name="password" placeholder={register?"Tối thiểu 10 ký tự":"Nhập mật khẩu"} autoComplete={register?"new-password":"current-password"} minLength={register?10:1} required maxLength={128}/>
          <button type="button" aria-label={visible?"Ẩn mật khẩu":"Hiện mật khẩu"} onClick={()=>setVisible(!visible)}>{visible?<EyeOff/>:<Eye/>}</button>
          </div>
         </div>
         {error&&<p className="entry-error" role="alert">{error}</p>}
         <button className="entry-submit" disabled={busy}>
           {busy?"Đang xử lý…":register?"Đăng ký khách hàng":"Đăng nhập"}<ArrowRight size={19}/>
         </button>
        </form>
        <div className="entry-switch">{register?"Đã có tài khoản?":"Khách hàng mới?"}{" "}
         <button type="button" disabled={busy} onClick={()=>{setRegister(!register);setVisible(false);setError("")}}>{register?"Đăng nhập":"Tạo tài khoản"}</button>
        </div>
        {import.meta.env.VITE_SHOW_DEMO_ACCOUNTS === '1' && <div className="demo-login">
          <strong>Tài khoản mẫu trên máy này</strong>
          <p>
            Điều phối: <code>dieuphoi</code> · Giám đốc: <code>giamdoc</code>
          </p>
          <p>
            Khách hàng: <code>khachhang</code> · Tài xế: <code>taixe</code> · Quản trị: <code>quantri</code>
          </p>
          <p>
            Mật khẩu chung: <code>Theo cấu hình FLEETFLOW_DEMO_PASSWORD</code>
          </p>
          <small>
            Dữ liệu được lưu vào cơ sở dữ liệu cục bộ. Đề xuất ghép dùng quy
            tắc kết hợp Ollama khi dịch vụ AI được bật. Điều phối xem xét trước khi phân công.
          </small>
        </div>}
       </div>
      </section>
    </main>
  );
}
export default function App() {
  const [user, setUser] = useState<User | null>(null),
    [checking, setChecking] = useState(true);
  useEffect(() => {
    let alive = true;
    api<User>("/auth/me")
      .then((u) => {
        if (alive) setUser(u);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setChecking(false);
      });
    const expired = () => setUser(null);
    window.addEventListener("session-expired", expired);
    return () => {
      alive = false;
      window.removeEventListener("session-expired", expired);
    };
  }, []);
  if (checking)
    return (
      <div className="loading-panel" role="status">
        Đang kiểm tra phiên đăng nhập…
      </div>
    );
  if (!user) return <Login onLogin={setUser} />;
  return (
    <OperationsWorkspace
      key={user.id}
      user={user}
      logout={async () => {
        await post("/auth/logout");
        setUser(null);
      }}
    />
  );
}
