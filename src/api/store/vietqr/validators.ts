import { authenticate, type MiddlewareRoute } from "@medusajs/framework/http"

export const storeVietqrMiddlewares: MiddlewareRoute[] = [
  {
    matcher: "/store/vietqr/orders/:id",
    methods: ["GET"],
    middlewares: [
      authenticate("customer", ["session", "bearer"], {
        allowUnauthenticated: true,
      }),
    ],
  },
  {
    matcher: "/store/vietqr/orders/:id/check",
    methods: ["POST"],
    middlewares: [
      authenticate("customer", ["session", "bearer"], {
        allowUnauthenticated: true,
      }),
    ],
  },
  {
    matcher: "/store/vietqr/orders/:id/stream",
    methods: ["GET"],
    middlewares: [
      authenticate("customer", ["session", "bearer"], {
        allowUnauthenticated: true,
      }),
    ],
  },
]
