"""Registro explícito de recursos; las reglas de cada dominio se conservan."""
from apps.usuarios.models import Trabajador
from apps.usuarios.forms import TrabajadorCrearForm
from apps.inventario.models import CategoriaRepuesto, Repuesto
from apps.inventario.api_forms import CategoriaForm, ArticuloForm
from apps.finanzas.api import FINANCE_RESOURCES

RESOURCES = {
    **FINANCE_RESOURCES,
    'trabajadores': (Trabajador, TrabajadorCrearForm, ('gerencia',)),
    'categorias': (CategoriaRepuesto, CategoriaForm, ('bodega', 'gerencia')),
    'articulos': (Repuesto, ArticuloForm, ('bodega', 'gerencia')),
}
