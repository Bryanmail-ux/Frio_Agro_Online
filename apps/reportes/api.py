"""Endpoints de solo lectura para panel, alertas y exportaciones."""
import json
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from django.db.models import Count, F, Q, Sum
from django.db.models.functions import TruncDate, TruncMonth
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from django.views.decorators.http import require_GET

from apps.finanzas.models import (
    Cliente, DocumentoVenta, FacturaCompra, NotaCredito, PagoDocumento,
    Presupuesto, Proveedor,
)
from config.api_common import (
    area_for_user,
    allowed,
    error,
    permission_denied,
    serialize,
)
from config.models import RegistroAuditoria
from config.api_resources import RESOURCES
from apps.inventario.api import serialize as serialize_movement
from apps.inventario.models import MovimientoBodega, Repuesto
from apps.obras.api import (
    SUPERVISOR_ROLES,
    obras_queryset_for,
    serialize_obra,
    serialize_solicitud,
)
from apps.obras.models import Obra, SolicitudMaterial
from apps.usuarios.models import Trabajador

from .excel import build_excel
from .filters import (
    InvalidReportFilter,
    filter_kardex_items,
    filter_queryset,
    filter_search,
)
from .pdf import build_pdf


REPORT_COLUMNS = {
    'clientes': (
        'rut', 'razon_social', 'telefono', 'correo', 'direccion',
        'representante', 'cargo_contacto', 'creado_el',
    ),
    'proveedores': (
        'rut', 'razon_social', 'giro', 'telefono', 'email', 'direccion',
        'encargado_pagos', 'correo_pagos', 'banco', 'tipo_cuenta',
        'numero_cuenta', 'creado_el',
    ),
    'facturas': (
        'id', 'proveedor', 'fecha', 'numero_documento', 'tipo_documento',
        'monto', 'observaciones', 'creado_el', 'descuento_general',
        'descuento_pronto_pago', 'tasa_iva', 'proveedor_nombre',
        'detalle_count', 'detalles_bloqueados',
    ),
    'documentos-venta': (
        'numero_documento', 'cliente_nombre', 'obra_codigo', 'fecha',
        'vencimiento', 'total', 'saldo', 'anulado',
    ),
    'presupuestos-venta': (
        'numero', 'cliente_nombre', 'obra_codigo', 'fecha', 'vencimiento',
        'estado', 'total',
    ),
    'pagos': (
        'documento_numero', 'fecha_pago', 'monto', 'metodo', 'referencia',
        'registrado_por_nombre',
    ),
    'notas-credito': (
        'numero_documento', 'documento_numero', 'fecha', 'motivo', 'monto',
    ),
    'ingresos': (
        'fecha_registro', 'articulo', 'cantidad', 'unidad_medida', 'responsable',
        'precio_unitario_neto', 'subtotal_neto', 'factura_id', 'observaciones',
    ),
    'salidas': (
        'fecha_registro', 'articulo', 'cantidad', 'unidad_medida', 'numero_ot',
        'cliente_nombre', 'receptor', 'responsable', 'costo_total_fifo', 'observaciones',
    ),
    'articulos': (
        'codigo_parte', 'descripcion', 'categoria_nombre', 'ubicacion_bodega',
        'unidad_medida_display', 'stock_actual', 'stock_reservado',
        'stock_minimo', 'activo',
    ),
    'kardex': (
        'id', 'fecha_registro', 'clase_movimiento', 'articulo', 'cantidad',
        'unidad_medida', 'variacion_stock_bodega', 'costo_total_fifo',
        'obra_codigo', 'cliente_nombre', 'receptor', 'responsable', 'destino',
        'motivo_operacion', 'referencia_movimiento', 'referencia_operacion',
        'referencia_lote', 'observaciones',
    ),
    'obras': (
        'codigo_ot', 'nombre', 'cliente_nombre', 'tipo_servicio', 'estado',
        'presupuesto_estimado', 'supervisor_nombre', 'fecha_inicio',
    ),
    'solicitudes': (
        'id', 'obra_codigo', 'articulo_nombre', 'cantidad_solicitada',
        'cantidad_reservada', 'cantidad_entregada', 'unidad_medida',
        'solicitado_por_nombre', 'estado',
    ),
}

REPORT_TITLES = {
    'clientes': 'Reporte de clientes',
    'proveedores': 'Reporte de proveedores',
    'facturas': 'Reporte de facturas de compra',
    'documentos-venta': 'Reporte de documentos de venta',
    'presupuestos-venta': 'Reporte de presupuestos de venta',
    'pagos': 'Reporte de pagos',
    'notas-credito': 'Reporte de notas de crédito',
    'ingresos': 'Reporte de ingresos de bodega',
    'salidas': 'Reporte de salidas de bodega',
    'articulos': 'Reporte de inventario',
    'kardex': 'Reporte de Kardex',
    'obras': 'Reporte de obras',
    'solicitudes': 'Reporte de solicitudes de materiales',
}

MOVEMENT_LABELS = {
    'INGRESO': 'Ingreso',
    'SALIDA': 'Egreso',
    'AJUSTE': 'Ajuste',
    'DEVOLUCION': 'Devolución',
    'MERMA_BODEGA': 'Merma en bodega',
    'MERMA_OBRA': 'Merma en obra',
    'DEV_BODEGA': 'Devolución a bodega',
    'DEV_PROVEEDOR': 'Devolución a proveedor',
    'USO_INTERNO': 'Uso interno',
    'CAMBIO': 'Ajuste por cambio de artículo',
    'ANULAR': 'Ajuste compensatorio (anulación)',
}


def _format_amount(value):
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return str(value)
    rendered = f'{amount:,.2f}'
    integer, fraction = rendered.split('.')
    fraction = fraction.rstrip('0')
    rendered = integer.replace(',', '.')
    if fraction:
        rendered += ',' + fraction
    return f'${rendered}'


def _display_value(resource, key, item):
    value = item.get(key)
    if value is None:
        return '—'
    if key == 'activo':
        return 'Activo' if value else 'Inactivo'
    if isinstance(value, bool):
        return 'Sí' if value else 'No'
    if resource == 'kardex' and key == 'clase_movimiento':
        return MOVEMENT_LABELS.get(value, value or '—')
    if resource == 'kardex' and key == 'variacion_stock_bodega':
        try:
            number = Decimal(str(value))
            rendered = format(number.normalize(), 'f')
            return f'+{rendered}' if number > 0 else rendered
        except (InvalidOperation, ValueError):
            return '—'
    if key == 'fecha_registro':
        occurred = value if hasattr(value, 'strftime') else parse_datetime(str(value))
        if occurred is None:
            return str(value)
        if timezone.is_aware(occurred):
            occurred = timezone.localtime(occurred)
        return occurred.strftime('%d-%m-%Y %H:%M')
    if key in {'fecha', 'fecha_inicio', 'fecha_termino', 'fecha_pago', 'vencimiento', 'creado_el'}:
        parsed_datetime = value if isinstance(value, datetime) else parse_datetime(str(value))
        if parsed_datetime is not None:
            if timezone.is_aware(parsed_datetime):
                parsed_datetime = timezone.localtime(parsed_datetime)
            return parsed_datetime.strftime('%d-%m-%Y %H:%M')
        parsed_date = value if isinstance(value, date) else parse_date(str(value))
        return parsed_date.strftime('%d-%m-%Y') if parsed_date else str(value)
    if key in {
        'monto', 'costo_total_fifo', 'presupuesto_estimado',
        'monto_materiales_estimado', 'monto_mano_obra_estimado',
        'total_estimado', 'total', 'saldo', 'precio_unitario', 'subtotal',
        'precio_unitario_neto', 'subtotal_neto',
    }:
        return _format_amount(value)
    if resource == 'articulos' and key == 'stock_actual':
        stock = Decimal(str(value))
        minimum = Decimal(str(item.get('stock_minimo') or 0))
        return f'{value} (Bajo)' if stock <= minimum else str(value)
    return str(value)


def _display_rows(resource, columns, rows):
    return [
        {
            key: _display_value(resource, key, item)
            for key, _ in columns
        }
        for item in rows
    ]


def _report_allowed(user, resource):
    if resource in ('ingresos', 'salidas'):
        return allowed(user, ('bodega', 'gerencia'))
    if resource in ('documentos-venta', 'presupuestos-venta', 'pagos', 'notas-credito'):
        return allowed(user, ('finanzas', 'gerencia'))
    if resource == 'articulos':
        return user.is_authenticated
    if resource == 'kardex':
        return allowed(user, ('gerencia',))
    if resource == 'obras':
        return allowed(user, ('gerencia', 'bodega', 'finanzas', *SUPERVISOR_ROLES))
    if resource == 'solicitudes':
        return allowed(user, ('gerencia', 'bodega', *SUPERVISOR_ROLES))
    if resource in RESOURCES:
        return allowed(user, RESOURCES[resource][2])
    return False


def _report_items(request, resource):
    if resource in ('ingresos', 'salidas'):
        queryset = MovimientoBodega.objects.select_related(
            'repuesto', 'responsable', 'receptor', 'cliente', 'recepcioningreso__factura',
        ).filter(tipo='INGRESO' if resource == 'ingresos' else 'SALIDA').order_by(
            '-fecha_registro', '-pk'
        )
        queryset = filter_queryset(resource, queryset, request.GET)
        return [serialize_movement(item) for item in queryset]

    if resource == 'pagos':
        queryset = PagoDocumento.objects.select_related(
            'documento', 'registrado_por'
        ).order_by('-fecha_pago', '-pk')
        queryset = filter_queryset(resource, queryset, request.GET)
        return [serialize(item) for item in queryset]

    if resource == 'articulos':
        queryset = Repuesto.objects.select_related('categoria').order_by('pk')
        queryset = filter_queryset(resource, queryset, request.GET)
        return [serialize(item) for item in queryset]

    if resource == 'kardex':
        from apps.inventario.operaciones_api import enriquecer_kardex

        queryset = (
            MovimientoBodega.objects.select_related(
                'repuesto', 'responsable', 'receptor', 'obra', 'cliente',
                'recepcioningreso__responsable', 'devolucion_fifo__consumo',
                'detalle_recepcion_compra__recepcion',
            )
            .prefetch_related('detalles_fifo__lote')
            .order_by('-fecha_registro', '-pk')
        )
        rows = [serialize_movement(item) for item in queryset]
        enriquecer_kardex(rows)
        return filter_kardex_items(rows, request.GET)

    if resource == 'obras':
        queryset = obras_queryset_for(request.user)
        queryset = filter_queryset(resource, queryset, request.GET)
        return [serialize_obra(item) for item in queryset]

    if resource == 'solicitudes':
        queryset = (
            SolicitudMaterial.objects.select_related(
                'obra__cliente', 'obra__supervisor', 'articulo',
                'solicitado_por', 'aprobado_por',
            )
            .filter(obra__in=obras_queryset_for(request.user))
            .order_by('-creado_el', '-pk')
        )
        queryset = filter_queryset(resource, queryset, request.GET)
        return [serialize_solicitud(item) for item in queryset]

    model = RESOURCES[resource][0]
    queryset = model.objects.order_by('pk')
    if resource == 'facturas':
        queryset = queryset.select_related('proveedor').prefetch_related(
            'detalles__articulo', 'detalles__recepciones', 'recepciones_compra',
        )
    queryset = filter_queryset(resource, queryset, request.GET)
    return [serialize(item) for item in queryset]


def _requested_columns(request, resource, rows):
    raw = request.GET.get('columns')
    if not raw:
        available = set(rows[0]) if rows else set(REPORT_COLUMNS[resource])
        keys = [key for key in REPORT_COLUMNS[resource] if key in available]
        return [(key, key.replace('_', ' ').capitalize()) for key in keys]
    try:
        requested = json.loads(raw)
    except (TypeError, ValueError):
        raise InvalidReportFilter('Las columnas del reporte no son válidas.')
    if not isinstance(requested, list) or len(requested) > 30:
        raise InvalidReportFilter('Las columnas del reporte no son válidas.')
    if not requested:
        if not rows:
            return []
        available = set(rows[0])
        keys = [key for key in REPORT_COLUMNS[resource] if key in available]
        return [(key, key.replace('_', ' ').capitalize()) for key in keys]
        return []
    allowed_columns = set(REPORT_COLUMNS[resource])
    columns = []
    for column in requested:
        if not isinstance(column, dict):
            raise InvalidReportFilter('Las columnas del reporte no son válidas.')
        key = column.get('key')
        label = column.get('label')
        if not isinstance(key, str) or key not in allowed_columns or not isinstance(label, str):
            raise InvalidReportFilter('Las columnas del reporte no son válidas.')
        columns.append((key, label.strip()[:100] or key))
    return columns


@require_GET
def export_report(request, resource, file_format):
    if not request.user.is_authenticated:
        return error('Inicia sesión.', 401)
    if resource not in REPORT_TITLES or not _report_allowed(request.user, resource):
        return permission_denied()
    if file_format not in ('pdf', 'xlsx', 'excel'):
        return error('Formato de reporte no disponible.', 404)
    try:
        items = _report_items(request, resource)
        items = filter_search(items, request.GET.get('q'))
        columns = _requested_columns(request, resource, items)
    except InvalidReportFilter as exc:
        return error(str(exc), 400)
    displayed_items = _display_rows(resource, columns, items)

    if file_format == 'pdf':
        content = build_pdf(REPORT_TITLES[resource], columns, displayed_items)
        content_type = 'application/pdf'
        extension = 'pdf'
    else:
        content = build_excel(REPORT_TITLES[resource], columns, displayed_items)
        content_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        extension = 'xlsx'
    response = HttpResponse(content, content_type=content_type)
    response['Content-Disposition'] = f'attachment; filename="{resource}.{extension}"'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


def _monthly_amount_series(queryset, amount_field, month_starts):
    totals = {
        row['month'].strftime('%Y-%m'): row['total']
        for row in queryset.annotate(month=TruncMonth('fecha'))
        .values('month')
        .annotate(total=Sum(amount_field))
        if row['month'] is not None
    }
    return [
        {
            'mes': month.strftime('%Y-%m'),
            'total': str(totals.get(month.strftime('%Y-%m'), Decimal('0'))),
        }
        for month in month_starts
    ]


def _activity_by_area():
    since = timezone.now() - timedelta(days=30)
    totals = {
        'Finanzas': 0,
        'Inventario': 0,
        'Obras': 0,
        'Administración': 0,
    }
    areas_by_app = {
        'finanzas': 'Finanzas',
        'inventario': 'Inventario',
        'obras': 'Obras',
        'usuarios': 'Administración',
        'frio_agroindustria': 'Administración',
    }
    rows = (
        RegistroAuditoria.objects.filter(fecha_registro__gte=since)
        .values('modelo')
        .annotate(cantidad=Count('pk'))
    )
    for row in rows:
        app_label = row['modelo'].split('.', 1)[0].lower()
        area = areas_by_app.get(app_label, 'Administración')
        totals[area] += row['cantidad']
    return [{'area': area, 'cantidad': cantidad} for area, cantidad in totals.items()]


@require_GET
def dashboard(request):
    if not request.user.is_authenticated:
        return error('Inicia sesión.', 401)
    if not allowed(request.user, ('gerencia',)):
        return permission_denied()

    today = timezone.localdate()
    month_start = today.replace(day=1)
    month_index = today.year * 12 + today.month - 1
    month_starts = []
    for offset in range(11, -1, -1):
        year, month = divmod(month_index - offset, 12)
        month_starts.append(date(year, month + 1, 1))

    month_movements = MovimientoBodega.objects.filter(
        fecha_registro__date__gte=month_start,
        fecha_registro__date__lte=today,
    )
    start = today - timedelta(days=29)
    grouped = (
        MovimientoBodega.objects.filter(
            fecha_registro__date__gte=start,
            fecha_registro__date__lte=today,
        )
        .annotate(dia=TruncDate('fecha_registro'))
        .values('dia')
        .annotate(
            ingresos=Count('pk', filter=Q(tipo='INGRESO')),
            salidas=Count('pk', filter=Q(tipo='SALIDA')),
        )
        .order_by('dia')
    )
    daily = {
        row['dia'].isoformat(): {
            'ingresos': row['ingresos'],
            'salidas': row['salidas'],
        }
        for row in grouped
        if row['dia'] is not None
    }
    chart = []
    for day_offset in range(30):
        day = start + timedelta(days=day_offset)
        values = daily.get(day.isoformat(), {'ingresos': 0, 'salidas': 0})
        chart.append({'fecha': day.isoformat(), **values})

    sales = _monthly_amount_series(
        DocumentoVenta.objects.filter(
            anulado=False,
            fecha__gte=month_starts[0],
            fecha__lte=today,
        ),
        'total',
        month_starts,
    )
    purchases = _monthly_amount_series(
        FacturaCompra.objects.filter(
            fecha__gte=month_starts[0],
            fecha__lte=today,
        ),
        'monto',
        month_starts,
    )

    from apps.inventario.operaciones_api import enriquecer_kardex

    recent = list(
        MovimientoBodega.objects.select_related(
            'repuesto', 'responsable', 'receptor', 'obra', 'cliente',
            'recepcioningreso__responsable',
        ).order_by('-fecha_registro', '-pk')[:8]
    )
    activities = [serialize_movement(item) for item in recent]
    enriquecer_kardex(activities)
    activities = [
        {
            'id': row.get('id'),
            'fecha': row.get('fecha_registro'),
            'tipo': row.get('clase_movimiento') or row.get('tipo'),
            'articulo': row.get('articulo'),
            'cantidad': row.get('cantidad'),
            'unidad': row.get('unidad_medida'),
            'obra': row.get('obra_codigo') or '',
            'responsable': row.get('responsable') or 'Sin registro',
        }
        for row in activities[:8]
    ]

    return JsonResponse({
        'kpis': {
            'total_articulos': Repuesto.objects.count(),
            'stock_critico': Repuesto.objects.filter(
                activo=True, stock_actual__lte=F('stock_minimo')
            ).count(),
            'ingresos_mes': month_movements.filter(tipo='INGRESO').count(),
            'salidas_mes': month_movements.filter(tipo='SALIDA').count(),
            'total_obras': Obra.objects.count(),
            'total_movimientos': MovimientoBodega.objects.count(),
            'total_facturas': FacturaCompra.objects.count(),
            'obras_activas': Obra.objects.exclude(estado='CERRADA').count(),
            'solicitudes_pendientes': SolicitudMaterial.objects.filter(
                estado='PENDIENTE'
            ).count(),
            'clientes_registrados': Cliente.objects.count(),
            'proveedores_registrados': Proveedor.objects.count(),
        },
        'movimientos_30_dias': chart,
        'actividad_por_area': _activity_by_area(),
        'ventas_por_mes': sales,
        'compras_por_mes': purchases,
        'actividades_kardex': activities,
    })


@require_GET
def account_summary(request):
    if not request.user.is_authenticated:
        return error('Inicia sesión.', 401)

    user = request.user
    role = (user.rol or '').strip().lower()
    area = area_for_user(user)
    metrics = []

    if area == 'Administración':
        since = timezone.now() - timedelta(days=30)
        metrics = [
            {'label': 'Usuarios', 'value': Trabajador.objects.count()},
            {
                'label': 'Actividades (30 días)',
                'value': RegistroAuditoria.objects.filter(
                    fecha_registro__gte=since
                ).count(),
            },
            {'label': 'Registros auditados', 'value': RegistroAuditoria.objects.count()},
        ]
    elif area == 'Finanzas':
        metrics = [
            {'label': 'Facturas registradas', 'value': FacturaCompra.objects.count()},
            {'label': 'Clientes', 'value': Cliente.objects.count()},
            {'label': 'Proveedores', 'value': Proveedor.objects.count()},
        ]
    elif area == 'Inventario':
        metrics = [
            {'label': 'Artículos', 'value': Repuesto.objects.count()},
            {'label': 'Movimientos', 'value': MovimientoBodega.objects.count()},
            {
                'label': 'Artículos con stock',
                'value': Repuesto.objects.filter(stock_actual__gt=0).count(),
            },
        ]
    elif role in SUPERVISOR_ROLES:
        works = obras_queryset_for(user)
        active_works = works.exclude(estado='CERRADA')
        metrics = [
            {'label': 'Obras activas', 'value': active_works.count()},
            {
                'label': 'Solicitudes',
                'value': SolicitudMaterial.objects.filter(obra__in=works).count(),
            },
            {
                'label': 'Personal asignado',
                'value': Trabajador.objects.filter(
                    Q(obras_supervisadas__in=active_works)
                    | Q(obras_asignadas_tecnico__in=active_works)
                ).distinct().count(),
            },
        ]

    return JsonResponse({'area': area, 'metrics': metrics})


@require_GET
def alerts(request):
    if not request.user.is_authenticated:
        return error('Inicia sesión.', 401)

    user = request.user
    today = timezone.localdate()
    next_week = today + timedelta(days=7)
    groups = []

    critical = Repuesto.objects.filter(
        activo=True, stock_actual__lte=F('stock_minimo')
    ).order_by('stock_actual', 'pk')
    critical_count = critical.count()
    if critical_count:
        groups.append({
            'tipo': 'stock',
            'mensaje': 'Artículo bajo stock mínimo',
            'count': critical_count,
            'items': [{
                'id': item.pk,
                'nombre': f'{item.codigo_parte} — {item.descripcion}',
            } for item in critical[:5]],
            'resource': 'articulos',
            'filters': {'stock_bajo': '1'},
        })

    if allowed(user, ('gerencia', 'bodega', *SUPERVISOR_ROLES)):
        pending = SolicitudMaterial.objects.filter(
            estado='PENDIENTE',
            obra__in=obras_queryset_for(user),
        ).select_related('obra', 'articulo').order_by('-creado_el')
        pending_count = pending.count()
        if pending_count:
            groups.append({
                'tipo': 'solicitud',
                'mensaje': 'Solicitud pendiente de aprobación',
                'count': pending_count,
                'items': [{
                    'id': item.pk,
                    'nombre': f'{item.obra.codigo_ot} — {item.articulo.descripcion}',
                } for item in pending[:5]],
                'resource': 'solicitudes',
                'filters': {'estado': 'PENDIENTE'},
            })

    if allowed(user, ('gerencia', 'bodega', 'finanzas', *SUPERVISOR_ROLES)):
        due_works = obras_queryset_for(user).filter(
            estado__in=('PLANIFICADA', 'EN_EJECUCION', 'PAUSADA'),
            fecha_termino_estimada__gte=today,
            fecha_termino_estimada__lte=next_week,
        ).order_by('fecha_termino_estimada', 'pk')
        due_count = due_works.count()
        if due_count:
            groups.append({
                'tipo': 'obra',
                'mensaje': 'Obra próxima a vencer',
                'count': due_count,
                'items': [{
                    'id': item.pk,
                    'nombre': f'{item.codigo_ot} — vence {item.fecha_termino_estimada}',
                } for item in due_works[:5]],
                'resource': 'obras',
                'filters': {'vence_proxima': '1'},
            })

    if allowed(user, ('gerencia', 'finanzas')):
        pending_documents = filter_queryset(
            'documentos-venta',
            DocumentoVenta.objects.select_related('cliente').order_by(
                'vencimiento', 'pk'
            ),
            {'saldo_pendiente': '1'},
        )
        documents_count = pending_documents.count()
        if documents_count:
            groups.append({
                'tipo': 'documento',
                'mensaje': 'Documento pendiente',
                'count': documents_count,
                'items': [{
                    'id': item.pk,
                    'nombre': f'{item.numero_documento} — {item.cliente.razon_social}',
                } for item in pending_documents[:5]],
                'resource': 'documentos-venta',
                'filters': {'saldo_pendiente': '1'},
            })

    return JsonResponse({
        'count': sum(group['count'] for group in groups),
        'groups': groups,
    })
