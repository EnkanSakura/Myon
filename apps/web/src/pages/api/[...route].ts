import { env } from 'cloudflare:workers';
import app from '@myon/back';
import type { AppBindings } from '@myon/back/types';
import type { APIRoute } from 'astro';

export const ALL: APIRoute = ({ request }) => {
  const bindings = env as unknown as AppBindings;
  // 本地 `astro dev` 运行时即便 wrangler.jsonc 带有生产 vars，也按 development 注入，
  // 供后端准确识别本地开发态（如跳过远端图片回源），生产构建期此分支会被静态消除。
  const runtimeBindings = import.meta.env.DEV
    ? new Proxy(bindings, {
        get(target, prop, receiver) {
          if (prop === 'ENVIRONMENT') return 'development';
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      })
    : bindings;
  return app.fetch(request, runtimeBindings);
};
