import { defineMiddlewares } from "@medusajs/framework/http"
import { adminVietqrMiddlewares } from "./admin/vietqr/validators"
import { storeVietqrMiddlewares } from "./store/vietqr/validators"

// Đăng ký middlewares validation & auth cho toàn bộ routes của plugin VietQR
export default defineMiddlewares({
  routes: [...adminVietqrMiddlewares, ...storeVietqrMiddlewares],
})
