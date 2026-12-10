// @vitest-environment jsdom

import assert from "node:assert/strict";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, test, vi } from "vitest";
import api from "../src/api/axios";
import { SEGUIMIENTO_MP_ACTUALIZADO } from "../src/api/seguimientoMp";
import Dashboard from "../src/pages/Dashboard";

const sesion = vi.hoisted(() => ({ usuario: null }));
vi.mock("../src/hooks/useAuth", () => ({ useAuth: () => sesion }));
vi.mock("../src/components/AppointmentCalendar", () => ({ default: () => <p>Calendario visible</p> }));

const CASO_A = {
  id: "31", paciente_id: 10, embarazo_id: 100, nombres: "Paciente", apellidos: "Alfa",
  comunidad: "Comunidad de prueba", detectado_en: "2026-10-01T05:30:00Z",
  edad_anios: 13, edad_meses: 8, edad_dias: 4, dias_transcurridos: 70,
};
const CASO_B = {
  ...CASO_A, id: "32", paciente_id: 20, embarazo_id: 200, apellidos: "Beta", comunidad: null,
  nombre_establecimiento: "Servicio de prueba", detectado_en: "2026-10-30T22:10:00Z", dias_transcurridos: 41,
};

function deferred() {
  let resolve;
  const promise = new Promise(resolver => { resolve = resolver; });
  return { promise, resolve };
}

function instalarApi(responder) {
  const consultas = [];
  vi.spyOn(api, "get").mockImplementation(async (url, options) => {
    if (url === "/citas/sin-proxima") return { data: { items: [] } };
    if (url !== "/seguimiento-mp/pendientes") throw new Error(`GET inesperado: ${url}`);
    consultas.push(options);
    return { data: await responder(consultas.length, options) };
  });
  return consultas;
}

function ExpedienteDePrueba() {
  const { search } = useLocation();
  return (
    <div>
      <p>Expediente abierto {search}</p>
      <Link to="/dashboard">Volver al inicio</Link>
    </div>
  );
}

function abrirDashboard() {
  return render(
    <MemoryRouter initialEntries={["/dashboard"]}>
      <Routes>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/pacientes/:id" element={<ExpedienteDePrueba />} />
      </Routes>
    </MemoryRouter>
  );
}

const buscarTabMp = () => screen.queryByRole("button", { name: /Casos MP pendientes/ });

beforeEach(() => {
  sesion.usuario = { id: 99, nombre_completo: "Usuario de prueba", permisos: ["pacientes.ver", "seguimiento_mp.ver"] };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("muestra el total autorizado, conserva orden y enlaza al embarazo correcto", async () => {
  const consultas = instalarApi(async () => ({ total: 2, casos: [CASO_A, CASO_B] }));
  abrirDashboard();

  const tab = await screen.findByRole("button", { name: "Casos MP pendientes (2)" });
  assert.equal(tab.getAttribute("aria-pressed"), "false");
  fireEvent.click(tab);

  const panel = screen.getByRole("region", { name: "Casos MP pendientes" });
  const casos = within(panel).getAllByRole("listitem");
  assert.equal(casos.length, 2);
  assert.ok(within(casos[0]).getByText("Paciente Alfa"));
  assert.ok(within(casos[1]).getByText("Paciente Beta"));
  assert.ok(within(casos[0]).getByText("13 años, 8 meses, 4 días"));
  assert.ok(within(casos[0]).getByText("Comunidad de prueba"));
  assert.ok(within(casos[1]).getByText("Servicio de prueba"));
  assert.ok(within(casos[0]).getByText("Pendiente de número MP"));
  assert.ok(within(casos[0]).getByText("70 días"));
  assert.equal(casos[0].querySelector("time").getAttribute("datetime"), CASO_A.detectado_en);
  const expediente = within(casos[0]).getByRole("link", { name: "Consultar expediente de Paciente Alfa" });
  assert.equal(expediente.getAttribute("href"), "/pacientes/10?embarazo_id=100");
  assert.deepEqual(consultas[0].params, { pagina: 1, limite: 20 });
});

test("una respuesta vacía exitosa omite pestaña y error sin alterar el calendario", async () => {
  const respuesta = deferred();
  const consultas = instalarApi(() => respuesta.promise);
  abrirDashboard();

  await waitFor(() => assert.equal(consultas.length, 1));
  await act(async () => respuesta.resolve({ total: 0, casos: [] }));

  assert.equal(buscarTabMp(), null);
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(screen.getByRole("button", { name: "Calendario de citas" }).getAttribute("aria-pressed"), "true");
});

test("el último pendiente confirmado como resuelto retira la pestaña y devuelve el foco", async () => {
  const actualizar = deferred();
  instalarApi(numero => numero === 1 ? { total: 1, casos: [CASO_A] } : actualizar.promise);
  abrirDashboard();

  const tab = await screen.findByRole("button", { name: "Casos MP pendientes (1)" });
  tab.focus();
  fireEvent.click(tab);
  fireEvent(window, new Event(SEGUIMIENTO_MP_ACTUALIZADO));
  assert.ok(buscarTabMp());
  await act(async () => actualizar.resolve({ total: 0, casos: [] }));

  assert.equal(buscarTabMp(), null);
  const calendario = screen.getByRole("button", { name: "Calendario de citas" });
  assert.equal(calendario.getAttribute("aria-pressed"), "true");
  assert.equal(document.activeElement, calendario);
});

test("un error de consulta se distingue de cero y se puede reintentar", async () => {
  instalarApi(numero => {
    if (numero === 1) throw new Error("Error de red de prueba");
    return { total: 1, casos: [CASO_A] };
  });
  abrirDashboard();

  const alerta = await screen.findByRole("alert");
  assert.match(alerta.textContent, /No se pudieron consultar los casos MP pendientes/);
  assert.equal(buscarTabMp(), null);
  fireEvent.click(within(alerta).getByRole("button", { name: "Reintentar" }));
  assert.ok(await screen.findByRole("button", { name: "Casos MP pendientes (1)" }));
  assert.equal(screen.queryByRole("alert"), null);
});

test("rehúsa cargar el listado cuando la sesión carece del permiso explícito", async () => {
  sesion.usuario = { ...sesion.usuario, rol: "director", permisos: ["pacientes.ver"] };
  const consultas = instalarApi(() => ({ total: 1, casos: [CASO_A] }));
  abrirDashboard();
  fireEvent(window, new Event(SEGUIMIENTO_MP_ACTUALIZADO));
  await screen.findByText("Calendario visible");
  assert.equal(buscarTabMp(), null);
  assert.equal(consultas.length, 0);
});

test("un 403 del backend retira datos que se consultaron antes de la revocación", async () => {
  instalarApi(numero => {
    if (numero === 1) return { total: 1, casos: [CASO_A] };
    throw Object.assign(new Error("Permiso revocado"), { response: { status: 403 } });
  });
  abrirDashboard();
  fireEvent.click(await screen.findByRole("button", { name: "Casos MP pendientes (1)" }));
  assert.ok(screen.getByText("Paciente Alfa"));
  fireEvent(window, new Event(SEGUIMIENTO_MP_ACTUALIZADO));

  const alerta = await screen.findByRole("alert");
  assert.match(alerta.textContent, /No tienes permiso/);
  assert.equal(screen.queryByText("Paciente Alfa"), null);
  assert.equal(buscarTabMp(), null);
});

test("consulta el total de nuevo al regresar desde un expediente", async () => {
  const consultas = instalarApi(numero => ({ total: numero === 1 ? 1 : 0, casos: numero === 1 ? [CASO_A] : [] }));
  abrirDashboard();
  fireEvent.click(await screen.findByRole("button", { name: "Casos MP pendientes (1)" }));
  fireEvent.click(screen.getByRole("link", { name: "Consultar expediente de Paciente Alfa" }));
  assert.ok(screen.getByText("Expediente abierto ?embarazo_id=100"));
  fireEvent.click(screen.getByRole("link", { name: "Volver al inicio" }));

  await waitFor(() => assert.equal(consultas.length, 2));
  assert.equal(buscarTabMp(), null);
});

test("una respuesta antigua abortada no restablece un pendiente resuelto", async () => {
  const anterior = deferred();
  const nueva = deferred();
  const consultas = instalarApi(numero => {
    if (numero === 1) return { total: 1, casos: [CASO_A] };
    return numero === 2 ? anterior.promise : nueva.promise;
  });
  abrirDashboard();
  await screen.findByRole("button", { name: "Casos MP pendientes (1)" });

  fireEvent(window, new Event(SEGUIMIENTO_MP_ACTUALIZADO));
  fireEvent(window, new Event(SEGUIMIENTO_MP_ACTUALIZADO));
  assert.equal(consultas[1].signal.aborted, true);
  await act(async () => nueva.resolve({ total: 0, casos: [] }));
  await act(async () => anterior.resolve({ total: 1, casos: [CASO_A] }));
  assert.equal(buscarTabMp(), null);
});

test("mantiene el total y consulta las páginas siguientes del backend", async () => {
  const primeraPagina = Array.from({ length: 20 }, (_, index) => ({ ...CASO_A, id: `caso-${index}` }));
  const consultas = instalarApi((_numero, { params }) => ({
    total: 21, casos: params.pagina === 1 ? primeraPagina : [CASO_B],
  }));
  abrirDashboard();

  fireEvent.click(await screen.findByRole("button", { name: "Casos MP pendientes (21)" }));
  fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
  await screen.findByText("Paciente Beta");

  assert.equal(consultas[1].params.pagina, 2);
  assert.ok(screen.getByRole("button", { name: "Casos MP pendientes (21)" }));
  assert.ok(screen.getByText("Página 2 de 2"));
});

test("revalida solo en vista MP visible y cancela la revisión cuando desaparece el último caso", async () => {
  const programar = vi.spyOn(window, "setInterval");
  const cancelar = vi.spyOn(window, "clearInterval");
  const visibilidad = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  const consultas = instalarApi(numero => (numero === 1 ? { total: 1, casos: [CASO_A] } : { total: 0, casos: [] }));
  abrirDashboard();

  fireEvent.click(await screen.findByRole("button", { name: "Casos MP pendientes (1)" }));
  const indiceIntervalo = programar.mock.calls.findIndex(([, espera]) => espera === 30_000);
  assert.ok(indiceIntervalo >= 0);
  const [revalidar] = programar.mock.calls[indiceIntervalo];
  const idIntervalo = programar.mock.results[indiceIntervalo].value;

  await act(async () => revalidar());
  assert.equal(consultas.length, 1);
  visibilidad.mockReturnValue("visible");
  await act(async () => revalidar());

  assert.equal(consultas.length, 2);
  assert.equal(buscarTabMp(), null);
  assert.ok(cancelar.mock.calls.some(([id]) => id === idIntervalo));
});
