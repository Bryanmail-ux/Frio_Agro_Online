# Frío y Agroindustrias SpA

Frontend independiente: `frontend/` (HTML, Bootstrap, JavaScript). En
desarrollo, sirva el repositorio desde su raíz y abra `/frontend/`; el logo se
encuentra en `frontend/img/logo_empresa.png` y se referencia desde la SPA con
una ruta relativa. Django localiza `img/logo_empresa.png` desde
`STATICFILES_DIRS`; `collectstatic` reúne los recursos en `STATIC_ROOT` para
producción.
Backend: Django con JSON, sesión, CSRF y PostgreSQL/Supabase o SQLite local.
El proyecto Django y sus puntos de entrada están en `config/`; las aplicaciones
de dominio y reportes están organizadas bajo `apps/`.

Consulta **LEEME_PRIMERO.md** para ejecutar, probar y revisar los cambios y el estado de las migraciones.

Para descuentos, precios, ejemplos de cálculo y la migración comercial pendiente, consulta `docs/DESCUENTOS_PRECIOS.txt`.
