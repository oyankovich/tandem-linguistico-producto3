/**
 * @file Módulo GraphQL de gestión de usuarios y autenticación.
 * @description Define el tipo GraphQL Usuario, las consultas y mutaciones CRUD
 * (registro, inicio de sesión con JWT, edición, cambio de rol y eliminación)
 * sobre la colección "usuarios" de MongoDB, además de la inicialización del
 * administrador por defecto.
 */

import {
    GraphQLObjectType,
    GraphQLString,
    GraphQLID,
    GraphQLList,
    GraphQLNonNull
} from 'graphql';

import bcrypt from 'bcrypt';
import { ObjectId } from 'mongodb';
import { connectDB } from '../config/db.js';
import { generarToken } from './auth.js';

/**
 * Tipo GraphQL que representa la información pública de un usuario (sin contraseña).
 * @type {GraphQLObjectType}
 */
const UsuarioType = new GraphQLObjectType({
    name: 'Usuario',
    fields: {
        id: {
            type: GraphQLID,
            /**
             * Convierte el ObjectId interno de MongoDB en cadena de texto.
             * @param {Object} usuario Documento del usuario obtenido de MongoDB.
             * @returns {string} Identificador del usuario en formato texto.
             */
            resolve: usuario => usuario._id.toString()
        },
        nombre: { type: GraphQLString },
        email: { type: GraphQLString },
        rol: { type: GraphQLString }
    }
});

/**
 * Objeto que agrupa las consultas (Query) GraphQL del módulo de usuarios.
 * @type {Object}
 */
export const usuariosQuery = {
    usuarios: {
        type: new GraphQLList(UsuarioType),
        /**
         * Devuelve el listado completo de usuarios registrados sin exponer sus contraseñas (solo administrador).
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {Object} args Argumentos de la consulta (sin parámetros).
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<Array<Object>>} Lista de documentos de usuarios sin el campo password.
         * @throws {Error} Si no hay sesión activa o el usuario no tiene rol de administrador.
         */
        async resolve(_, args, context) {
            if (!context.usuario || context.usuario.rol !== 'admin') {
                throw new Error('Solo los administradores pueden consultar todos los usuarios');
            }

            const db = await connectDB();

            return db.collection('usuarios')
                .find({}, { projection: { password: 0 } })
                .toArray();
        }
    }
};

/**
 * Objeto que agrupa las mutaciones (Mutation) GraphQL del módulo de usuarios.
 * @type {Object}
 */
export const usuariosMutation = {

    registrarUsuario: {
        type: UsuarioType,
        args: {
            nombre: { type: new GraphQLNonNull(GraphQLString) },
            email: { type: new GraphQLNonNull(GraphQLString) },
            password: { type: new GraphQLNonNull(GraphQLString) }
        },
        /**
         * Registra un nuevo usuario con rol 'particular' y contraseña cifrada con bcrypt.
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{nombre: string, email: string, password: string}} args Datos de registro del usuario.
         * @returns {Promise<Object>} Datos del usuario recién creado (sin contraseña).
         * @throws {Error} Si faltan campos, la contraseña tiene menos de 8 caracteres o el email ya existe.
         */
        async resolve(_, args) {
            const db = await connectDB();
            const usuarios = db.collection('usuarios');

            const nombre = args.nombre.trim();
            const email = args.email.trim().toLowerCase();
            const password = args.password;

            if (!nombre || !email || !password.trim()) {
                throw new Error('Todos los campos son obligatorios');
            }

            if (password.length < 8) {
                throw new Error('La contraseña debe tener al menos 8 caracteres');
            }

            if (await usuarios.findOne({ email })) {
                throw new Error('Ya existe un usuario con ese email');
            }

            const passwordHash = await bcrypt.hash(password, 10);

            const nuevoUsuario = {
                nombre,
                email,
                password: passwordHash,
                rol: 'particular'
            };

            const resultado = await usuarios.insertOne(nuevoUsuario);

            return {
                _id: resultado.insertedId,
                nombre,
                email,
                rol: 'particular'
            };
        }
    },

    loginUsuario: {
        type: GraphQLString,
        args: {
            email: { type: new GraphQLNonNull(GraphQLString) },
            password: { type: new GraphQLNonNull(GraphQLString) }
        },
        /**
         * Autentica a un usuario verificando su correo y contraseña y devuelve un token JWT.
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{email: string, password: string}} args Credenciales de acceso.
         * @returns {Promise<string>} Token JWT firmado válido para autenticar peticiones posteriores.
         * @throws {Error} Si el correo no existe o la contraseña no coincide con el hash almacenado.
         */
        async resolve(_, args) {
            const db = await connectDB();

            const email = args.email.trim().toLowerCase();

            const usuario = await db.collection('usuarios').findOne({ email });

            if (!usuario) {
                throw new Error('Email o contraseña incorrectos');
            }

            const passwordCorrecta = await bcrypt.compare(
                args.password,
                usuario.password
            );

            if (!passwordCorrecta) {
                throw new Error('Email o contraseña incorrectos');
            }

            return generarToken(usuario);
        }
    },

    actualizarUsuario: {
        type: UsuarioType,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) },
            nombre: { type: GraphQLString },
            email: { type: GraphQLString },
            password: { type: GraphQLString }
        },
        /**
         * Actualiza los datos indicados de un usuario existente (solo administrador).
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{id: string, nombre?: string, email?: string, password?: string}} args ID y campos opcionales a modificar.
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<Object>} Documento del usuario actualizado sin la contraseña.
         * @throws {Error} Si no es administrador, el ID es inválido, el email está duplicado o no hay cambios.
         */
        async resolve(_, args, context) {
            if (!context.usuario || context.usuario.rol !== 'admin') {
                throw new Error('Solo los administradores pueden modificar usuarios');
            }

            if (!ObjectId.isValid(args.id)) {
                throw new Error('ID no válido');
            }

            const db = await connectDB();
            const usuarios = db.collection('usuarios');
            const id = new ObjectId(args.id);

            const usuario = await usuarios.findOne({ _id: id });

            if (!usuario) {
                throw new Error('Usuario no encontrado');
            }

            const cambios = {};

            if (args.nombre !== undefined) {
                if (!args.nombre.trim()) throw new Error('Nombre no válido');
                cambios.nombre = args.nombre.trim();
            }

            if (args.email !== undefined) {
                const email = args.email.trim().toLowerCase();

                if (!email) throw new Error('Email no válido');

                const existente = await usuarios.findOne({
                    email,
                    _id: { $ne: id }
                });

                if (existente) throw new Error('Email ya registrado');

                cambios.email = email;
            }

            if (args.password !== undefined) {
                if (args.password.length < 8) {
                    throw new Error('La contraseña debe tener al menos 8 caracteres');
                }

                cambios.password = await bcrypt.hash(args.password, 10);
            }

            if (Object.keys(cambios).length === 0) {
                throw new Error('No has indicado ningún dato para modificar');
            }

            await usuarios.updateOne({ _id: id }, { $set: cambios });

            return usuarios.findOne(
                { _id: id },
                { projection: { password: 0 } }
            );
        }
    },

    cambiarRolUsuario: {
        type: UsuarioType,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) },
            rol: { type: new GraphQLNonNull(GraphQLString) }
        },
        /**
         * Modifica el rol de un usuario registrado ('particular', 'tecnico' o 'admin') (solo administrador).
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{id: string, rol: string}} args Identificador del usuario y nuevo rol asignado.
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<Object>} Documento del usuario con el nuevo rol (sin contraseña).
         * @throws {Error} Si no es administrador, el rol no está permitido, el ID es inválido o el usuario no existe.
         */
        async resolve(_, args, context) {
            if (!context.usuario || context.usuario.rol !== 'admin') {
                throw new Error('Solo los administradores pueden cambiar roles');
            }

            const rolesPermitidos = ['particular', 'tecnico', 'admin'];

            if (!rolesPermitidos.includes(args.rol)) {
                throw new Error('Rol no válido');
            }

            if (!ObjectId.isValid(args.id)) {
                throw new Error('ID no válido');
            }

            const db = await connectDB();
            const id = new ObjectId(args.id);

            const resultado = await db.collection('usuarios').updateOne(
                { _id: id },
                { $set: { rol: args.rol } }
            );

            if (resultado.matchedCount === 0) {
                throw new Error('Usuario no encontrado');
            }

            return db.collection('usuarios').findOne(
                { _id: id },
                { projection: { password: 0 } }
            );
        }
    },

    eliminarUsuario: {
        type: GraphQLString,
        args: {
            id: { type: new GraphQLNonNull(GraphQLID) }
        },
        /**
         * Elimina permanentemente un usuario de la base de datos por su ID (solo administrador).
         * @param {*} _ Objeto raíz de GraphQL (no utilizado).
         * @param {{id: string}} args Identificador del usuario a eliminar.
         * @param {Object} context Contexto GraphQL con los datos del usuario autenticado.
         * @returns {Promise<string>} Mensaje de confirmación de la eliminación.
         * @throws {Error} Si no es administrador, el ID es inválido o el usuario no existe.
         */
        async resolve(_, args, context) {
            if (!context.usuario || context.usuario.rol !== 'admin') {
                throw new Error('Solo los administradores pueden eliminar usuarios');
            }

            if (!ObjectId.isValid(args.id)) {
                throw new Error('ID no válido');
            }

            const db = await connectDB();

            const resultado = await db.collection('usuarios').deleteOne({
                _id: new ObjectId(args.id)
            });

            if (resultado.deletedCount === 0) {
                throw new Error('Usuario no encontrado');
            }

            return 'Usuario eliminado correctamente';
        }
    }

};

/**
 * Comprueba si existe algún usuario con rol 'admin' en la base de datos y,
 * si no existe, crea el administrador inicial por defecto al arrancar el servidor.
 * @returns {Promise<void>}
 */
export async function crearUsuarioAdmin() {
    const db = await connectDB();
    const usuarios = db.collection('usuarios');

    const adminExistente = await usuarios.findOne({ rol: 'admin' });

    if (adminExistente) {
        console.log('Ya existe un usuario administrador');
        return;
    }

    const hashedPassword = await bcrypt.hash('admin123', 10);

    const nuevoAdmin = {
        nombre: 'Admin',
        email: 'admin@gmail.com',
        password: hashedPassword,
        rol: 'admin'
    };

    await usuarios.insertOne(nuevoAdmin);
    console.log('Usuario administrador creado con éxito');
}