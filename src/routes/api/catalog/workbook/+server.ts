import { json } from '@sveltejs/kit';
import { action } from '$lib/server/http';
import { catalogViewRoles, hasAnyRole } from '$lib/server/identity';
import { readQuoteWorkbook } from '$lib/server/order-db';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
  const identity = await locals.getCurrentIdentity();
  if (!identity || !hasAnyRole(identity, catalogViewRoles)) return json({ error: { code: 'FORBIDDEN', message: '没有查看资料库权限' } }, { status: 403 });
  const { searchParams } = url;
  return action(() => ({ data: readQuoteWorkbook(
    searchParams.get('source_id') || '',
    Math.max(0, Number.parseInt(searchParams.get('sheet') || '', 10) || 0),
    Math.max(1, Number.parseInt(searchParams.get('page') || '', 10) || 1)
  ) }));
};
