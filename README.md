# 每日两站

GitHub Pages 托管的纯静态单页（每日一「好看」+ 一「有趣」）。

- 数据与权限：Supabase Auth + Postgres RLS（登录用户只读 items、读写 notes，服务端 service_role 才写 items）。
- 前端只含公开 Supabase URL 与 anon key，不含任何 service_role 或令牌。

本地修改后在项目根目录运行：`node scripts/deploy.js`
