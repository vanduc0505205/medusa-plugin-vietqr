import { Module } from "@medusajs/framework/utils"
import { VIETQR_MODULE } from "./constants"
import VietqrModuleService from "./service"

export { VIETQR_MODULE }
export * from "./constants"
export * from "./types"

export default Module(VIETQR_MODULE, {
  service: VietqrModuleService,
})
