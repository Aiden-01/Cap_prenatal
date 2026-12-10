// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import api from "../src/api/axios";
import { registrarNumeroCasoMp, SEGUIMIENTO_MP_ACTUALIZADO, validarNumeroCasoMp } from "../src/api/seguimientoMp";

vi.mock("../src/api/axios", () => ({ default: { put: vi.fn() } }));

describe("Cliente de seguimiento MP", () => {
  it("admite los separadores del backend y conserva los ceros iniciales", () => {
    expect(validarNumeroCasoMp(" MP-0027/2026.A ")).toBe("MP-0027/2026.A");
    expect(validarNumeroCasoMp("Caso 003(_:A)#4")).toBe("Caso 003(_:A)#4");
    expect(validarNumeroCasoMp("MP-0027\n")).toBeNull();
    expect(validarNumeroCasoMp("MP-\u200B0027")).toBeNull();
    expect(validarNumeroCasoMp("---")).toBeNull();
    expect(validarNumeroCasoMp("A".repeat(121))).toBeNull();
  });

  it("invalida las consultas únicamente después de una escritura confirmada", async () => {
    const escuchar = vi.fn();
    window.addEventListener(SEGUIMIENTO_MP_ACTUALIZADO, escuchar);
    try {
      const conflicto = { response: { status: 409 } };
      const cuerpo = { numero_mp: "MP-0027/2026.A", version: 2 };
      api.put.mockRejectedValueOnce(conflicto);
      await expect(registrarNumeroCasoMp(19, 34, cuerpo)).rejects.toBe(conflicto);
      expect(escuchar).not.toHaveBeenCalled();

      const guardado = { tiene_numero: true, numero_pendiente: false, version: 3 };
      api.put.mockResolvedValueOnce({ data: guardado });
      await expect(registrarNumeroCasoMp(19, 34, cuerpo)).resolves.toEqual(guardado);
      expect(api.put).toHaveBeenLastCalledWith("/seguimiento-mp/pacientes/19/embarazos/34/numero", cuerpo);
      expect(escuchar).toHaveBeenCalledTimes(1);
      expect(escuchar.mock.calls[0][0].detail).toBeUndefined();
    } finally {
      window.removeEventListener(SEGUIMIENTO_MP_ACTUALIZADO, escuchar);
    }
  });
});
