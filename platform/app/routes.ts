import {
  type RouteConfig,
  index,
  route,
} from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("healthz", "routes/health.ts"),
  route("api/auth/*", "routes/api.auth.ts"),
  route("admin/members", "routes/admin.members.tsx"),
  route("admin/members/new", "routes/admin.members.new.tsx"),
  route("admin/members/import", "routes/admin.members.import.tsx"),
  route("admin/members/:memberId", "routes/admin.member-detail.tsx"),
] satisfies RouteConfig;
