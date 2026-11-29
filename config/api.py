"""Punto de entrada compatible con las rutas existentes; operaciones por dominio."""
from django.http import HttpResponseServerError, JsonResponse
from config.api_common import CorsMiddleware
from apps.usuarios.api import session, sign_in, sign_out
from config.api_crud import collection, detail


def internal_error(request):
    message = 'Ha ocurrido un error, intente nuevamente'
    if request.path.startswith('/api/'):
        return JsonResponse({'error': message}, status=500)
    return HttpResponseServerError(message)
