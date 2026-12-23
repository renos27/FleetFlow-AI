import { resilientFetch } from "./resilientFetch";
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
  captureHeaders?: (headers:Headers)=>void,
): Promise<T> {
  let res: Response;
  try {
    res = await resilientFetch(`/api${path}`, {
      credentials: "same-origin",
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(
      "Không kết nối được server. Kiểm tra ứng dụng đang chạy rồi tải lại dữ liệu.",
      0,
    );
  }
  if (!res.ok) {
    let detail: unknown;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* fall back to HTTP status */
    }
    if (res.status === 401 && path !== "/auth/login")
      window.dispatchEvent(new Event("session-expired"));
    if (Array.isArray(detail))
      throw new ApiError(
        detail
          .map(
            (d: { loc: string[]; msg: string }) =>
              `${d.loc.slice(1).join(".")}: ${d.msg}`,
          )
          .join("\n"),
        res.status,
      );
    throw new ApiError(
      typeof detail === "string"
        ? detail
        : `Không thể kết nối API (HTTP ${res.status}).`,
      res.status,
    );
  }
  captureHeaders?.(res.headers);
  return res.json();
}
export async function apiPage<T>(path:string){
 let meta={page:1,page_size:25,total:0,pages:1};
 const items=await api<T[]>(path,{},headers=>{meta={page:Number(headers.get('X-Pagination-page')||1),page_size:Number(headers.get('X-Pagination-page-size')||25),total:Number(headers.get('X-Pagination-total')||0),pages:Number(headers.get('X-Pagination-pages')||1)}});
 return {items,meta};
}
export const post = <T>(path: string, data: unknown = {}) =>
  api<T>(path, { method: "POST", body: JSON.stringify(data) });
