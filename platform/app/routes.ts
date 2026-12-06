import {
  type RouteConfig,
  index,
  route,
} from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("sign-in", "routes/sign-in.tsx"),
  route("sign-out", "routes/sign-out.ts"),
  route("forgot-password", "routes/forgot-password.tsx"),
  route("reset-password", "routes/reset-password.tsx"),
  route("healthz", "routes/health.ts"),
  route("api/auth/*", "routes/api.auth.ts"),
  route("admin/members", "routes/admin.members.tsx"),
  route("admin/members/new", "routes/admin.members.new.tsx"),
  route("admin/members/import", "routes/admin.members.import.tsx"),
  route("admin/members/:memberId", "routes/admin.member-detail.tsx"),
  route("admin/applications", "routes/admin.applications.tsx"),
  route("admin/applications/:applicationId", "routes/admin.applications.detail.tsx"),
  route("admin/applications/:applicationId/media/:kind", "routes/admin.applications.media.ts"),
  route("admin/attendance", "routes/admin.attendance.tsx"),
  route("admin/attendance/:sessionId", "routes/admin.attendance.session.tsx"),
  route("admin/attendance/:sessionId/export", "routes/admin.attendance.export.ts"),
] satisfies RouteConfig;
