/**
 * @file Módulo GraphQL de intercambios de idiomas (Persona 4).
 *
 * Porta al backend las operaciones de intercambios del módulo almacenaje.js del
 * Producto 2 (obtenerIntercambios, guardarIntercambio y borrarIntercambio) con
 * persistencia en la colección "intercambios" de MongoDB, y añade:
 *  - la edición de un intercambio (para completar el CRUD),
 *  - la moderación por parte del administrador (aceptar o rechazar),
 *  - consultas con filtros, paginación y un resumen agregado por idioma y tipo.
 *
 * Reglas de acceso (el token JWT llega en la cabecera Authorization: Bearer <token>):
 *  - Cualquier usuario con sesión puede crear intercambios; se crean en estado "pendiente".
 *  - Un usuario sin rol admin solo ve los intercambios aceptados y los suyos propios.
 *  - El administrador ve todos, y es el único que puede aceptarlos o rechazarlos.
 *  - Solo el autor o el administrador pueden editar o borrar un intercambio.
 */

import {
    GraphQLObjectType,
    GraphQLString,
    GraphQLID,
    GraphQLInt,
    GraphQLList,
    GraphQLNonNull,
    GraphQLEnumType,
    GraphQLError
} from 'graphql';

import { ObjectId } from 'mongodb';
import { connectDB } from '../config/db.js';
import { requiereAutenticacion, requiereAdmin } from './auth.js';

/** Nombre de la colección de MongoDB (la misma que lee el módulo de selecciones). */
const COLECCION = 'intercambios';

/** Valores permitidos para el tipo, iguales que en el Producto 2. */
const TIPOS = ['Ofrezco idioma', 'Busco idioma'];

/** Niveles del Marco Común Europeo de Referencia, como en el Producto 2. */
const NIVELES = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

/** Límite máximo de resultados por consulta, para no devolver colecciones enteras. */
const LIMITE_MAXIMO = 100;

const REGEX_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REGEX_FECHA = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// Tipos GraphQL
// ---------------------------------------------------------------------------

/**
 * Estado de moderación de un intercambio.
 * En MongoDB se guarda en minúsculas ("pendiente", "aceptado", "rechazado").
 */
const EstadoIntercambioEnum = new GraphQLEnumType({
    name: 'EstadoIntercambio',
    description: 'Estado de moderación de un intercambio',
    values: {
        PENDIENTE: { value: 'pendiente', description: 'Recién creado, a la espera del administrador' },
        ACEPTADO: { value: 'aceptado', description: 'Aprobado por el administrador y visible para todos' },
        RECHAZADO: { value: 'rechazado', description: 'Rechazado por el administrador' }
    }
});

/** Ordenaciones disponibles para el listado y su equivalente en MongoDB. */
const ORDENES = {
    FECHA_ASC: { fecha: 1 },
    FECHA_DESC: { fecha: -1 },
    RECIENTES: { creadoEn: -1 }
};

/** Campos por los que se puede ordenar el listado. */
const OrdenIntercambiosEnum = new GraphQLEnumType({
    name: 'OrdenIntercambios',
    values: {
        FECHA_ASC: { description: 'Por fecha del intercambio, de la más próxima a la más lejana' },
        FECHA_DESC: { description: 'Por fecha del intercambio, de la más lejana a la más próxima' },
        RECIENTES: { description: 'Los creados más recientemente primero' }
    }
});

/**
 * Tipo GraphQL de un intercambio.
 * Los campos titulo, email, fecha, idioma, nivel, descripcion y tipo son los mismos
 * que el objeto intercambio del Producto 2; el resto se añaden en el backend.
 */
const IntercambioType = new GraphQLObjectType({
    name: 'Intercambio',
    description: 'Oferta o petición de intercambio de idiomas',
    fields: {
        id: { type: GraphQLID, resolve: intercambio => intercambio._id.toString() },
        titulo: { type: GraphQLString },
        email: { type: GraphQLString, description: 'Email de contacto' },
        fecha: { type: GraphQLString, description: 'Fecha del intercambio (AAAA-MM-DD)' },
        idioma: { type: GraphQLString },
        nivel: { type: GraphQLString, description: 'A1, A2, B1, B2, C1 o C2' },
        descripcion: { type: GraphQLString },
        tipo: { type: GraphQLString, description: '"Ofrezco idioma" o "Busco idioma"' },
        estado: { type: EstadoIntercambioEnum },
        creadoPor: { type: GraphQLID, description: 'Id del usuario que lo creó' },
        creadoEn: { type: GraphQLString, description: 'Fecha y hora de creación (ISO 8601)' },
        moderadoPor: { type: GraphQLID, description: 'Id del administrador que lo aceptó o rechazó' },
        moderadoEn: { type: GraphQLString },
        motivoRechazo: { type: GraphQLString }
    }
});

/** Número de intercambios por idioma y tipo (los datos del gráfico del Producto 2). */
const ResumenIdiomaType = new GraphQLObjectType({
    name: 'ResumenIdioma',
    description: 'Recuento de intercambios aceptados de un idioma',
    fields: {
        idioma: { type: GraphQLString },
        ofertas: { type: GraphQLInt },
        peticiones: { type: GraphQLInt },
        total: { type: GraphQLInt }
    }
});

// ---------------------------------------------------------------------------
// Funciones auxiliares
// ---------------------------------------------------------------------------

/**
 * Lanza un error de GraphQL con un código que el cliente puede interpretar.
 * @param {string} mensaje Texto del error.
 * @param {string} codigo BAD_USER_INPUT, NOT_FOUND o FORBIDDEN.
 * @throws {GraphQLError} Siempre.
 */
function error(mensaje, codigo) {
    throw new GraphQLError(mensaje, { extensions: { code: codigo } });
}

/**
 * Convierte un id de texto en ObjectId.
 * @param {string} id Id del intercambio.
 * @returns {ObjectId}
 * @throws {GraphQLError} Si el id no tiene un formato válido.
 */
function convertirId(id) {
    if (!ObjectId.isValid(id)) error('ID de intercambio no válido', 'BAD_USER_INPUT');
    return new ObjectId(id);
}

/**
 * Escapa un texto para usarlo dentro de una expresión regular de MongoDB.
 * @param {string} texto
 * @returns {string}
 */
function escaparRegex(texto) {
    return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Devuelve la fecha de hoy en formato AAAA-MM-DD.
 * @returns {string}
 */
function hoyISO() {
    return new Date().toISOString().slice(0, 10);
}

/**
 * Indica si el usuario del token es administrador.
 * @param {{rol: string}} usuario Datos del token.
 * @returns {boolean}
 */
function esAdmin(usuario) {
    return usuario.rol === 'admin';
}

/**
 * Valida y normaliza los datos de un intercambio, con las mismas reglas que el
 * formulario del Producto 2.
 * @param {Object} datos Campos recibidos (en una edición pueden faltar algunos).
 * @param {boolean} parcial true en una edición: solo se validan los campos presentes.
 * @returns {Object} Campos limpios, listos para guardar.
 * @throws {GraphQLError} Con todos los problemas encontrados, separados por "; ".
 */
function validarIntercambio(datos, parcial = false) {
    const limpio = {};
    const errores = [];
    const presente = campo => datos[campo] !== undefined && datos[campo] !== null;
    const debeValidar = campo => !parcial || presente(campo);

    if (debeValidar('titulo')) {
        const titulo = (datos.titulo ?? '').trim();
        if (titulo.length < 3 || titulo.length > 100) errores.push('El título debe tener entre 3 y 100 caracteres');
        else limpio.titulo = titulo;
    }

    if (debeValidar('email')) {
        const email = (datos.email ?? '').trim().toLowerCase();
        if (!REGEX_EMAIL.test(email)) errores.push('El email no es válido');
        else limpio.email = email;
    }

    if (debeValidar('fecha')) {
        const fecha = (datos.fecha ?? '').trim();
        const fechaValida = REGEX_FECHA.test(fecha) && !Number.isNaN(Date.parse(fecha))
            && new Date(fecha).toISOString().slice(0, 10) === fecha;
        if (!fechaValida) errores.push('La fecha debe tener el formato AAAA-MM-DD');
        else if (fecha < hoyISO()) errores.push('La fecha no puede ser anterior a hoy');
        else limpio.fecha = fecha;
    }

    if (debeValidar('idioma')) {
        const idioma = (datos.idioma ?? '').trim();
        if (!idioma || idioma.length > 40) errores.push('El idioma es obligatorio (máximo 40 caracteres)');
        else limpio.idioma = idioma.charAt(0).toUpperCase() + idioma.slice(1).toLowerCase();
    }

    if (debeValidar('nivel')) {
        const nivel = (datos.nivel ?? '').trim().toUpperCase();
        if (!NIVELES.includes(nivel)) errores.push(`El nivel debe ser uno de: ${NIVELES.join(', ')}`);
        else limpio.nivel = nivel;
    }

    if (debeValidar('descripcion')) {
        const descripcion = (datos.descripcion ?? '').trim();
        if (descripcion.length < 10 || descripcion.length > 500) errores.push('La descripción debe tener entre 10 y 500 caracteres');
        else limpio.descripcion = descripcion;
    }

    if (debeValidar('tipo')) {
        const tipo = (datos.tipo ?? '').trim();
        if (!TIPOS.includes(tipo)) errores.push(`El tipo debe ser "${TIPOS[0]}" o "${TIPOS[1]}"`);
        else limpio.tipo = tipo;
    }

    if (errores.length) error(errores.join('; '), 'BAD_USER_INPUT');
    return limpio;
}

/**
 * Busca un intercambio por id y comprueba que existe.
 * @param {import('mongodb').Db} db
 * @param {ObjectId} id
 * @returns {Promise<Object>} Documento del intercambio.
 * @throws {GraphQLError} NOT_FOUND si no existe.
 */
async function buscarOFallar(db, id) {
    const intercambio = await db.collection(COLECCION).findOne({ _id: id });
    if (!intercambio) error('Intercambio no encontrado', 'NOT_FOUND');
    return intercambio;
}

/**
 * Comprueba que el usuario es el autor del intercambio o un administrador.
 * @param {Object} intercambio Documento de MongoDB.
 * @param {{id: string, rol: string}} usuario Datos del token.
 * @throws {GraphQLError} FORBIDDEN si no tiene permiso.
 */
function comprobarAutorOAdmin(intercambio, usuario) {
    if (!esAdmin(usuario) && intercambio.creadoPor !== usuario.id) {
        error('Solo el autor del intercambio o un administrador pueden hacer esto', 'FORBIDDEN');
    }
}

/**
 * Cambia el estado de moderación de un intercambio (solo administrador).
 * @param {Object} context Contexto GraphQL con el usuario del token.
 * @param {string} idTexto Id del intercambio.
 * @param {'aceptado'|'rechazado'} nuevoEstado
 * @param {string} [motivo] Motivo del rechazo.
 * @returns {Promise<Object>} Intercambio actualizado.
 */
async function moderar(context, idTexto, nuevoEstado, motivo) {
    const admin = requiereAdmin(context);
    const id = convertirId(idTexto);
    const db = await connectDB();
    const intercambio = await buscarOFallar(db, id);

    if (intercambio.estado === nuevoEstado) {
        error(`El intercambio ya está ${nuevoEstado}`, 'BAD_USER_INPUT');
    }

    const cambios = {
        estado: nuevoEstado,
        moderadoPor: admin.id,
        moderadoEn: new Date().toISOString(),
        motivoRechazo: nuevoEstado === 'rechazado' ? (motivo?.trim() || null) : null
    };

    await db.collection(COLECCION).updateOne({ _id: id }, { $set: cambios });
    return { ...intercambio, ...cambios };
}

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

export const intercambiosQuery = {

    /**
     * Lista los intercambios con filtros opcionales, orden y paginación.
     * Equivale a obtenerIntercambios() del Producto 2.
     * Un usuario normal solo recibe los aceptados y los suyos; el admin, todos.
     */
    intercambios: {
        type: new GraphQLList(IntercambioType),
        description: 'Lista de intercambios con filtros opcionales (requiere sesión)',
        args: {
            tipo: { type: GraphQLString, description: '"Ofrezco idioma" o "Busco idioma"' },
            idioma: { type: GraphQLString },
            nivel: { type: GraphQLString },
            estado: { type: EstadoIntercambioEnum, description: 'Solo para el administrador' },
            email: { type: GraphQLString, description: 'Intercambios de un email de contacto' },
            texto: { type: GraphQLString, description: 'Busca en el título y la descripción' },
            desde: { type: GraphQLString, description: 'Fecha mínima (AAAA-MM-DD)' },
            hasta: { type: GraphQLString, description: 'Fecha máxima (AAAA-MM-DD)' },
            orden: { type: OrdenIntercambiosEnum, defaultValue: 'FECHA_ASC' },
            limite: { type: GraphQLInt, defaultValue: 50 },
            saltar: { type: GraphQLInt, defaultValue: 0 }
        },
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const filtro = {};

            if (args.tipo) filtro.tipo = args.tipo.trim();
            if (args.idioma) filtro.idioma = { $regex: `^${escaparRegex(args.idioma.trim())}$`, $options: 'i' };
            if (args.nivel) filtro.nivel = args.nivel.trim().toUpperCase();
            if (args.email) filtro.email = args.email.trim().toLowerCase();
            if (args.texto) {
                const patron = { $regex: escaparRegex(args.texto.trim()), $options: 'i' };
                filtro.$or = [{ titulo: patron }, { descripcion: patron }];
            }
            if (args.desde || args.hasta) {
                filtro.fecha = {};
                if (args.desde) filtro.fecha.$gte = args.desde;
                if (args.hasta) filtro.fecha.$lte = args.hasta;
            }

            if (esAdmin(usuario)) {
                if (args.estado) filtro.estado = args.estado;
            } else {
                if (args.estado && args.estado !== 'aceptado') {
                    error('Solo el administrador puede filtrar por estado pendiente o rechazado', 'FORBIDDEN');
                }
                // Visibles: los aceptados de todos + los propios en cualquier estado
                const visibilidad = [{ estado: 'aceptado' }, { creadoPor: usuario.id }];
                filtro.$and = [{ $or: visibilidad }];
            }

            if (args.limite < 1 || args.limite > LIMITE_MAXIMO) {
                error(`El límite debe estar entre 1 y ${LIMITE_MAXIMO}`, 'BAD_USER_INPUT');
            }
            if (args.saltar < 0) error('"saltar" no puede ser negativo', 'BAD_USER_INPUT');

            const db = await connectDB();
            return db.collection(COLECCION)
                .find(filtro)
                .sort(ORDENES[args.orden])
                .skip(args.saltar)
                .limit(args.limite)
                .toArray();
        }
    },

    /** Devuelve un intercambio por su id, si el usuario tiene permiso para verlo. */
    intercambio: {
        type: IntercambioType,
        args: { id: { type: new GraphQLNonNull(GraphQLID) } },
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const db = await connectDB();
            const intercambio = await buscarOFallar(db, convertirId(args.id));

            const visible = esAdmin(usuario) || intercambio.estado === 'aceptado' || intercambio.creadoPor === usuario.id;
            if (!visible) error('Intercambio no encontrado', 'NOT_FOUND');
            return intercambio;
        }
    },

    /**
     * Recuento de intercambios aceptados por idioma, separando ofertas y peticiones.
     * Son los datos que dibujaba el gráfico canvas del Producto 2, calculados en MongoDB.
     */
    resumenIntercambios: {
        type: new GraphQLList(ResumenIdiomaType),
        async resolve(_, args, context) {
            requiereAutenticacion(context);
            const db = await connectDB();

            const grupos = await db.collection(COLECCION).aggregate([
                { $match: { estado: 'aceptado' } },
                { $group: { _id: { idioma: '$idioma', tipo: '$tipo' }, cantidad: { $sum: 1 } } }
            ]).toArray();

            const porIdioma = new Map();
            for (const { _id, cantidad } of grupos) {
                const fila = porIdioma.get(_id.idioma) ?? { idioma: _id.idioma, ofertas: 0, peticiones: 0, total: 0 };
                if (_id.tipo === 'Ofrezco idioma') fila.ofertas += cantidad;
                else fila.peticiones += cantidad;
                fila.total += cantidad;
                porIdioma.set(_id.idioma, fila);
            }

            return [...porIdioma.values()].sort((a, b) => b.total - a.total || a.idioma.localeCompare(b.idioma));
        }
    }
};

// ---------------------------------------------------------------------------
// Modificaciones
// ---------------------------------------------------------------------------

export const intercambiosMutation = {

    /**
     * Crea un intercambio. Equivale a guardarIntercambio() del Producto 2.
     * Queda "pendiente" hasta que un administrador lo acepte; si lo crea un
     * administrador, queda aceptado directamente.
     */
    crearIntercambio: {
        type: IntercambioType,
        args: {
            titulo: { type: new GraphQLNonNull(GraphQLString) },
            email: { type: GraphQLString, description: 'Si se omite, se usa el email del usuario logueado' },
            fecha: { type: new GraphQLNonNull(GraphQLString) },
            idioma: { type: new GraphQLNonNull(GraphQLString) },
            nivel: { type: new GraphQLNonNull(GraphQLString) },
            descripcion: { type: new GraphQLNonNull(GraphQLString) },
            tipo: { type: new GraphQLNonNull(GraphQLString) }
        },
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const datos = validarIntercambio({ ...args, email: args.email ?? usuario.email });
            const ahora = new Date().toISOString();

            const nuevo = {
                ...datos,
                estado: esAdmin(usuario) ? 'aceptado' : 'pendiente',
                creadoPor: usuario.id,
                creadoEn: ahora,
                moderadoPor: esAdmin(usuario) ? usuario.id : null,
                moderadoEn: esAdmin(usuario) ? ahora : null,
                motivoRechazo: null
            };

            const db = await connectDB();
            const resultado = await db.collection(COLECCION).insertOne(nuevo);
            return { _id: resultado.insertedId, ...nuevo };
        }
    },

    /**
     * Edita los campos indicados de un intercambio (autor o administrador).
     * Si lo edita su autor, vuelve a quedar pendiente de moderación.
     */
    actualizarIntercambio: {
        type: IntercambioType,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) },
            titulo: { type: GraphQLString },
            email: { type: GraphQLString },
            fecha: { type: GraphQLString },
            idioma: { type: GraphQLString },
            nivel: { type: GraphQLString },
            descripcion: { type: GraphQLString },
            tipo: { type: GraphQLString }
        },
        async resolve(_, { id: idTexto, ...campos }, context) {
            const usuario = requiereAutenticacion(context);
            const id = convertirId(idTexto);
            const db = await connectDB();
            const intercambio = await buscarOFallar(db, id);
            comprobarAutorOAdmin(intercambio, usuario);

            const cambios = validarIntercambio(campos, true);
            if (Object.keys(cambios).length === 0) {
                error('No has indicado ningún dato para modificar', 'BAD_USER_INPUT');
            }

            if (!esAdmin(usuario)) {
                Object.assign(cambios, { estado: 'pendiente', moderadoPor: null, moderadoEn: null, motivoRechazo: null });
            }

            await db.collection(COLECCION).updateOne({ _id: id }, { $set: cambios });
            return { ...intercambio, ...cambios };
        }
    },

    /** Acepta un intercambio para que sea visible para todos (solo administrador). */
    aceptarIntercambio: {
        type: IntercambioType,
        args: { id: { type: new GraphQLNonNull(GraphQLID) } },
        resolve: (_, args, context) => moderar(context, args.id, 'aceptado')
    },

    /** Rechaza un intercambio, con un motivo opcional (solo administrador). */
    rechazarIntercambio: {
        type: IntercambioType,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) },
            motivo: { type: GraphQLString }
        },
        resolve: (_, args, context) => moderar(context, args.id, 'rechazado', args.motivo)
    },

    /**
     * Borra un intercambio (autor o administrador). Equivale a borrarIntercambio()
     * del Producto 2. También lo quita de las selecciones de los usuarios, para que
     * no queden selecciones de intercambios que ya no existen.
     */
    borrarIntercambio: {
        type: GraphQLString,
        args: { id: { type: new GraphQLNonNull(GraphQLID) } },
        async resolve(_, args, context) {
            const usuario = requiereAutenticacion(context);
            const id = convertirId(args.id);
            const db = await connectDB();
            const intercambio = await buscarOFallar(db, id);
            comprobarAutorOAdmin(intercambio, usuario);

            await db.collection(COLECCION).deleteOne({ _id: id });
            await db.collection('seleccionados').deleteMany({ intercambioId: id });

            return 'Intercambio eliminado correctamente';
        }
    }
};
