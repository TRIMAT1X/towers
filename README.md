# Towers

Sistema del box de CrossFit Towers (sedes Morón y Haedo).

- `index.html`: gestión (para la PC): staff, socios, pagos, clases, caja, kiosco, usuarios y rangos.
- `app.html`: app de los alumnos (para el celular): reservas, pagos y perfil.
- `firestore.rules`: reglas de seguridad de la base de datos (se pegan en Firebase → Firestore → Reglas).

Las dos páginas usan la misma base de datos en Firebase (proyecto `towers-box`), así que lo que se cambia en una aparece al instante en la otra. Se entra con DNI y contraseña.
