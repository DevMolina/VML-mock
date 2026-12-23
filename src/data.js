const TEST_USER = {
  id: 8,
  nombre: "ViaRapida",
  // Credenciales del login del mock. No son las de Leoncy QA: se configuran en Render (MOCK_LOGIN_EMAIL y
  // MOCK_LOGIN_PASSWORD) y deben coincidir con las que tiene guardadas el servicio del simulador en Vía Rápida
  // (setCredentials). Los valores por defecto son ficticios, solo para correr el mock en local.
  email: process.env.MOCK_LOGIN_EMAIL || "usuario.mock@example.com",
  password: process.env.MOCK_LOGIN_PASSWORD || "clave-mock-local",
  admin: false,
  tokenId: 10,
};

// Catálogo real de Leoncy QA (GET /api/via-rapida/listar-paquetes, sondeo B-01 del 2026-12-22)
const PACKAGES = [
  {
    "paquete_id": 1,
    "nombre_producto": "Plan Vía Rápida y Segura Particulares",
    "descripcion": [
      {
        "detalle": 1,
        "titulo": "Póliza de Responsabilidad Civil Extracontractual solo daños",
        "items": [
          "Cubriría los daños causados por tu vehículo en un accidente de tránsito y ser responsable del mismo hasta por 15 SMMLV ($21.352.500), con un deducible de 10% mínimo 1 SMMLV.",
          "Asistencia jurídica telefónica.",
          "Atención del accidente en el lugar del incidente donde exista cobertura (tenemos coberturapresencial en 22 ciudades de Colombia) con nuestros investigadores que se encargarán de recaudar todo el material probatorio para determinar la responsabilidad o no de nuestro afiliadoy de ser posible realizar la conciliación en el sitio del accidente y atención virtual en el resto del país"
        ]
      },
      {
        "detalle": 2,
        "titulo": "Beneficios a los comparendos impuestos durante la vigencia de tu afiliación",
        "items": [
          "Te avisan cuando sea impuesto un comparendo de tránsito a los vehículos afiliados y estén reportados en el SIMIT.",
          "Análisis del comparendo por nuestro departamento jurídico, cuando lo solicites si desea realizar impugnación del comparendo.",
          "Ahorro adicional del 12.5%, BRO pagará por ti el valor del curso pedagógico que realices enlos cías autorizados (este % aplica para los comparendos que estén dentro del tiempo estipulado por la ley para el descuento del 50%)."
        ]
      }
    ],
    "valor": 120000,
    "vigencia": 12
  },
  {
    "paquete_id": 2,
    "nombre_producto": "Plan Via Rápida y Segura Carga",
    "descripcion": [
      {
        "detalle": 1,
        "titulo": "Póliza de Responsabilidad Civil Extracontractual solo daños",
        "items": [
          "Cubriría los daños causados por tu vehículo en un accidente de tránsito y ser responsable del mismo hasta por 15 SMMLV ($21.352.500), con un deducible de 10% mínimo 1 SMMLV.",
          "Asistencia jurídica telefónica.",
          "Atención del accidente en el lugar del incidente donde exista cobertura (tenemos coberturapresencial en 22 ciudades de Colombia) con nuestros investigadores que se encargarán de recaudar todo el material probatorio para determinar la responsabilidad o no de nuestro afiliadoy de ser posible realizar la conciliación en el sitio del accidente y atención virtual en el resto del país"
        ]
      },
      {
        "detalle": 2,
        "titulo": "Beneficios a los comparendos impuestos durante la vigencia de tu afiliación",
        "items": [
          "Te avisan cuando sea impuesto un comparendo de tránsito a los vehículos afiliados y estén reportados en el SIMIT.",
          "Análisis del comparendo por nuestro departamento jurídico, cuando lo solicites si desea realizar impugnación del comparendo.",
          "Ahorro adicional del 12.5%, BRO pagará por ti el valor del curso pedagógico que realices enlos cías autorizados (este % aplica para los comparendos que estén dentro del tiempo estipulado por la ley para el descuento del 50%)."
        ]
      }
    ],
    "valor": 140000,
    "vigencia": 12
  },
  {
    "paquete_id": 3,
    "nombre_producto": "Plan Vía Rápida y Segura Motos",
    "descripcion": [
      {
        "detalle": 1,
        "titulo": "Póliza de Responsabilidad Civil Extracontractual solo daños",
        "items": [
          "Cubriría los daños causados por tu vehículo en un accidente de tránsito y ser responsable del mismo hasta por 7 SMMLV ($9.964.500), con un deducible de 10% de la perdida, mínimo 1 SMMLV.",
          "Asistencia jurídica telefónica.",
          "Atención del accidente en el lugar del incidente donde exista cobertura (tenemos coberturapresencial en 22 ciudades de Colombia) con nuestros investigadores que se encargarán de recaudar todo el material probatorio para determinar la responsabilidad o no de nuestro afiliadoy de ser posible realizar la conciliación en el sitio del accidente y atención virtual en el resto del país"
        ]
      },
      {
        "detalle": 2,
        "titulo": "Beneficios a los comparendos impuestos durante la vigencia de tu afiliación",
        "items": [
          "Te avisan cuando sea impuesto un comparendo de tránsito a los vehículos afiliados y estén reportados en el SIMIT.",
          "Análisis del comparendo por nuestro departamento jurídico, cuando lo solicites si desea realizar impugnación del comparendo.",
          "Ahorro adicional del 12.5%, BRO pagará por ti el valor del curso pedagógico que realices enlos cías autorizados (este % aplica para los comparendos que estén dentro del tiempo estipulado por la ley para el descuento del 50%)."
        ]
      }
    ],
    "valor": 110000,
    "vigencia": 12
  }
];

module.exports = { TEST_USER, PACKAGES };
