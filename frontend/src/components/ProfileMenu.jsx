import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, KeyRound, LogOut, Mail, UserRound } from 'lucide-react';
import api from '../api/axios';
import { etiquetaCargoProfesional } from '../utils/cargosProfesionales';
import './profile-menu.css';

function ProfileDetails({ name, username }) {
  const [profile, setProfile] = useState(null);
  const [loadingError, setLoadingError] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    api.get('/auth/perfil', { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) setProfile(data);
      })
      .catch(() => {
        if (!request.signal.aborted) setLoadingError(true);
      });
    return () => request.abort();
  }, []);

  const cargo = etiquetaCargoProfesional(profile?.cargo?.codigo, profile?.cargo?.nombre);
  return (
    <div className="profile-details">
      <p className="profile-full-name">{name}</p>
      {username && <p className="profile-username">@{username}</p>}
      {profile ? (
        <>
          <p className="profile-email">{profile.email || 'Sin correo registrado'}</p>
          {cargo && <span className="profile-cargo">{cargo}</span>}
        </>
      ) : (
        <p role="status" className="profile-email">
          {loadingError ? 'No se pudieron consultar los datos del perfil.' : 'Consultando perfil…'}
        </p>
      )}
    </div>
  );
}

export default function ProfileMenu({ usuario, triggerRef, onChangePassword, onChangeEmail, onLogout }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const panelId = useId();
  const name = usuario.nombre_completo?.trim() || usuario.username || 'Mi cuenta';
  const nameParts = (usuario.nombre_completo?.trim() || usuario.username || '').split(/\s+/).filter(Boolean);
  const initials = [nameParts[0], ...(nameParts.length > 1 ? [nameParts.at(-1)] : [])]
    .filter(Boolean)
    .map(part => Array.from(part)[0])
    .join('')
    .toLocaleUpperCase('es');

  useEffect(() => {
    if (!open) return;
    const dismissOutside = event => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside);
    return () => document.removeEventListener('pointerdown', dismissOutside);
  }, [open]);

  const closeAndFocus = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const runAction = handler => {
    closeAndFocus();
    handler();
  };

  return (
    <div
      className="profile-menu"
      ref={root}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          closeAndFocus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="profile-trigger"
        aria-label="Menú de perfil"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(value => !value)}
      >
        <span className="profile-avatar" aria-hidden="true">
          {initials || <UserRound size={17} />}
        </span>
        <span className="profile-trigger-name">{name}</span>
        <ChevronDown className="profile-chevron" size={15} aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="profile-panel">
          <ProfileDetails name={name} username={usuario.username} />
          <div className="profile-actions">
            <button type="button" onClick={() => runAction(onChangePassword)}>
              <KeyRound size={17} aria-hidden="true" />Cambiar contraseña
            </button>
            <button type="button" onClick={() => runAction(onChangeEmail)}>
              <Mail size={17} aria-hidden="true" />Cambiar correo electrónico
            </button>
          </div>
          <div className="profile-actions">
            <button type="button" className="profile-sign-out" onClick={() => runAction(onLogout)}>
              <LogOut size={17} aria-hidden="true" />Cerrar sesión
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
