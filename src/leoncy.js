// Contrato REAL de Leoncy QA (qa-services.vmltechnologies.com), observado con el sondeo del 2026-12-22
// y la matriz de vacíos del 2026-12-23 (grupo F) (qa/automation/src/leoncy-probe.js en OperationIntegrationVip, 142 llamadas). Cada regla cita el sondeo que la confirma.
// Lo que el sondeo no cubrió está marcado "supuesto del mock".

// ---------------- Registro: validaciones (400 "Errores de validación") ----------------
// Orden de los errores como los devuelve Leoncy (D-15: tipoDocumento antes que identificacion; D-33: fechaNacimiento antes que nit)
// ciudad y paquete_nombre son obligatorios (F-ciudad-*, F-paquete_nombre-*: null, ausente, "" y espacios → 400). nit y fechaConstitucion no (F-nit-*, F-fechaConstitucion-*).
// Supuesto del mock: la posición de ciudad y paquete_nombre en la lista (el sondeo cambia un campo a la vez)
const REQUIRED = ["nombres", "apellidos", "tipoDocumento", "identificacion", "correo", "celular", "fechaNacimiento", "ciudad", "placa", "categoriaVehiculo", "referencia", "paquete_id", "paquete_nombre"];
// ciudad: letras (con tildes y ñ) y espacios. "Bogotá", "Santa Marta", "Cañasgordas", "bogota", "B" y el texto "null" se aceptan;
// "11001" (número o texto), "Bogota1", "Bogota D.C.", "Bogota-Cundinamarca" y "Bogota, Cundinamarca" no (F-ciudad-*)
// Salto de línea aceptado (F-ciudad-CAT-SALTO, "DON \nMATIAS" → 201): espacios en blanco en general
const CIUDAD = /^[\p{L}\s]+$/u;
// Más de 255 caracteres: la BD de Leoncy falla con 500 (F-ciudad-L255 → 201, F-ciudad-L256 → 500)
const CIUDAD_MAX = 255;
// Aceptados: CC (C-01), CE (D-14), NIT (D-33 solo falla por nit y fecha). Rechazados: "1" (D-13), "PA" (D-15), "XX" (D-16).
// Supuesto del mock: TI, NUIP y otros no se probaron; se rechazan hasta confirmarlos.
const TIPOS_DOCUMENTO = ["CC", "CE", "NIT"];

const empty = (v) => v === undefined || v === null || String(v).trim() === "";
const required = (f) => ({ field: f, message: `El campo '${f}' es obligatorio` });

function validateRegistro(body) {
  const b = body || {};
  const errors = [];
  for (const f of REQUIRED) {
    // Vacío o nulo cuenta como ausente (D-10, D-11, D-12, D-30). referencia "null" como texto se acepta (D-37).
    if (empty(b[f])) { errors.push(required(f)); continue; }
    const v = String(b[f]);
    switch (f) {
      case "tipoDocumento":
        if (!TIPOS_DOCUMENTO.includes(v)) errors.push({ field: f, message: "El tipo de documento no es válido" });
        break;
      case "identificacion":
        // Ceros a la izquierda (D-17) y número JSON (D-18) se aceptan; letras no (D-15)
        if (!/^\d{6,}$/.test(v)) errors.push({ field: f, message: "La identificación solo debe contener números y debe tener al menos 6 dígitos" });
        break;
      case "correo":
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errors.push({ field: f, message: "El correo no es válido" });
        break;
      case "celular":
        // "+573001234567" (D-29) y "300" (D-28) se rechazan
        if (!/^\d{7,15}$/.test(v)) errors.push({ field: f, message: "El celular debe contener solo números (7 a 15 dígitos)" });
        break;
      case "fechaNacimiento":
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
          errors.push({ field: f, message: "La fecha de nacimiento debe ser YYYY-MM-DD y debe ser una fecha válida" });
        }
        break;
      case "ciudad":
        if (!CIUDAD.test(v)) errors.push({ field: f, message: "La ciudad solo debe contener letras" });
        break;
      case "placa":
        // ABC123 (C-01), moto ABC12A (D-23) y minúsculas (D-24) se aceptan; guion (D-25) y 7 caracteres (D-26) no
        if (!/^[A-Za-z]{3}\d{2}[A-Za-z0-9]$/.test(v)) errors.push({ field: f, message: "Formato de placa inválido" });
        break;
      default:
        // categoriaVehiculo no se valida: "6", "livianos", "Motos" y "Pesados" se aceptan (D-19…D-22).
        // paquete_id no se compara con el catálogo: 999 se acepta (D-34). paquete_nombre no se compara (D-36).
        break;
    }
  }
  // Persona jurídica: nit con guion y dígito de verificación (D-33). Leoncy sigue exigiendo fechaNacimiento (D-33).
  // Supuesto del mock: el error de nit va al final de la lista (D-33 solo muestra que va después de fechaNacimiento)
  if (b.tipoDocumento === "NIT" && !/^\d{6,10}-\d$/.test(String(b.nit ?? ""))) {
    errors.push({ field: "nit", message: "El NIT debe tener formato válido (Ej: 900123456-1) y debe contener entre 6 y 10 dígitos antes del guion" });
  }
  return errors;
}

const validationBody = (errors) => ({ message: "Errores de validación", errors });

// 500 de Leoncy cuando ciudad supera la columna (F-ciudad-L256). Se evalúa después de las validaciones (supuesto del mock)
const datoMuyLargo = (body) => {
  const c = body && body.ciudad;
  return typeof c === "string" && c.length > CIUDAD_MAX ? { message: "Error en el proceso de registro", error: "Data too long for column 'ciudad' at row 1" } : null;
};

// ---------------- Registro: respuestas ----------------
// 201 (C-01). identificacion vuelve con el mismo tipo que llegó (D-18: número → número)
const registroOk = (id, b) => ({
  id, identificacion: b.identificacion ?? null, nombres: b.nombres ?? null, apellidos: b.apellidos ?? null,
  placa: b.placa ?? null, paquete_id: b.paquete_id ?? null, mensajes: ["Cuenta de usuario creada en BRO"],
});
// Duplicado: Leoncy controla UN plan vigente por PLACA, sin importar identificación, paquete ni referencia (C-02…C-05).
// La misma referencia con otra placa se acepta (C-06): la referencia no es llave de duplicado. La respuesta no trae la referencia.
const planVigente = (placa, plan) => ({
  success: false, message: `El vehículo con placa ${placa} ya tiene un plan vigente asociado a un paquete.`,
  plan: { fecha_inicio: plan.fecha_inicio, fecha_fin: plan.fecha_fin },
});
// Volver a registrar a un cliente inactivado (E-03)
const inactivoParaPaquete = (b, plan) => ({
  success: false,
  message: `El cliente con identificación ${b.identificacion} está inactivo para el paquete ${b.paquete_id} y el vehiculo con placa ${b.placa}.`,
  inactivo: { placa: plan.placa, id: plan.broId, paquete_id: plan.paquete_id, fecha_inactivacion: plan.fecha_inactivacion },
});

// ---------------- Inactivar / activar ----------------
function validateToggle(body) {
  const b = body || {};
  const errors = [];
  // E-08: faltan identificacion y paquete_id → los dos errores. Supuesto del mock: placa no se exige
  for (const f of ["identificacion", "paquete_id"]) if (empty(b[f])) errors.push(required(f));
  return errors;
}
// E-06 / E-07: 404 cuando no hay registro para identificación + placa + paquete
const sinRegistro = (b) => ({
  success: false,
  message: `No se encontró un registro previo para el cliente con identificación ${b.identificacion}, placa ${b.placa} y paquete_id ${b.paquete_id}.`,
});
// E-01 (con el error de ortografía "identifación" tal como responde Leoncy) y E-02 (ya inactivo: 200 success=true)
const inactivado = (b, plan) => ({ success: true, message: `Cliente con identifación ${b.identificacion} ha sido INACTIVADO exitosamente.`, id: plan.broId, paquete_id: plan.paquete_id });
const yaInactivo = (b, plan) => ({ success: true, message: `Cliente con identificación ${b.identificacion} ya se encuentra INACTIVO.`, id: plan.broId, paquete_id: plan.paquete_id });
// E-04 (200) y E-05 (ya activo: 404)
const activado = (b) => ({ success: true, message: `Cliente con placa ${b.placa} ha sido ACTIVADO exitosamente.` });
const yaActivo = (b) => ({ success: false, message: `Cliente con placa ${b.placa} ya se encuentra ACTIVO.` });

// ---------------- Autenticación ----------------
const AUTH = {
  loginInvalido: { message: "Usuario o contraseña incorrectos" }, // A-03: 401, sin cookie
  sinToken: { auth: false, message: "No se proporcionó token." }, // D-40: 403
  tokenInvalido: { auth: false, message: "Token de usuario inválido o no registrado." }, // A-04: 401
  errorInterno: { message: "Error interno del servidor" }, // D-39: cuerpo que no es JSON → 500
};

module.exports = {
  TIPOS_DOCUMENTO, validateRegistro, validationBody, datoMuyLargo, registroOk, planVigente, inactivoParaPaquete,
  validateToggle, sinRegistro, inactivado, yaInactivo, activado, yaActivo, AUTH,
};
