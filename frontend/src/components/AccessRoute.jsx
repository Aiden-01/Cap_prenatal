import { Navigate, useLocation } from 'react-router-dom';
import { safeReturn, SEGUIMIENTO_MP_ENLACE } from '../utils/safeReturn';
import { useAuth } from '../hooks/useAuth';
import { canAccess } from '../utils/accessRules';

export default function AccessRoute({ access, children }) {
  const { usuario } = useAuth();
  const location = useLocation();
  if (!usuario) {
    const destino = location.pathname === SEGUIMIENTO_MP_ENLACE ? `${location.pathname}${location.hash}` : location.pathname;
    return <Navigate to="/login" replace state={{ returnTo: safeReturn(destino) }} />;
  }
  if (usuario.requiere_cambio_password) return <Navigate to="/cambiar-password-obligatorio" replace />;
  if (access && !canAccess(usuario, access)) return <Navigate to="/dashboard" replace />;
  return children;
}
