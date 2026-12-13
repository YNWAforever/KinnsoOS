import { backendFailure, failure } from '../../../../../../lib/api/server';
import { uuid } from '../../../../../../lib/api/validation';
import { jpegResponse, photoContext } from '../../../../../../lib/newsroom/photos.server';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await photoContext(request, false, true);
    if (ctx.response) return ctx.response;
    const { id } = await params;
    if (!uuid(id)) return failure('NOT_FOUND', 404);
    const { data, error } = await ctx.client.rpc('newsroom_photo_ops', {
      p_action: 'preview', p_input: { id },
    });
    if (error) return backendFailure(error);
    return jpegResponse(data);
  } catch {
    return failure('UNAVAILABLE', 503);
  }
}
