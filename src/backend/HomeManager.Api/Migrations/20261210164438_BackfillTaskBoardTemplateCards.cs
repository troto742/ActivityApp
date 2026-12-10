using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeManager.Api.Migrations
{
    /// <inheritdoc />
    public partial class BackfillTaskBoardTemplateCards : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                WITH template_cards(board_name, title, description) AS (
                    VALUES
                    ('rutina diaria', 'Ventilar y hacer las camas', 'Empezar el día dejando los dormitorios listos.'),
                    ('rutina diaria', 'Recoger la cocina', 'Dejar despejadas las superficies principales.'),
                    ('rutina diaria', 'Revisar ropa y lavadoras', 'Comprobar si hace falta poner, tender o recoger ropa.'),
                    ('rutina diaria', 'Orden rápido de la casa', 'Dedicar unos minutos a devolver cada cosa a su sitio.'),
                    ('rutina diaria', 'Preparar el día siguiente', 'Dejar listas las cosas importantes de mañana.'),
                    ('rutina semanal', 'Planificar el menú semanal', 'Decidir las comidas principales antes de comprar.'),
                    ('rutina semanal', 'Preparar la lista de compra', 'Revisar despensa, nevera e inventario.'),
                    ('rutina semanal', 'Cambiar sábanas y toallas', NULL),
                    ('rutina semanal', 'Limpieza general', 'Repaso semanal de las zonas principales.'),
                    ('rutina semanal', 'Revisar la agenda familiar', 'Comprobar citas, tareas y necesidades de la próxima semana.'),
                    ('limpieza', 'Limpiar la cocina', NULL),
                    ('limpieza', 'Limpiar los baños', NULL),
                    ('limpieza', 'Aspirar y fregar suelos', NULL),
                    ('limpieza', 'Quitar el polvo', 'Repasar muebles, estanterías y superficies.'),
                    ('limpieza', 'Organizar la lavandería', NULL),
                    ('proyecto del hogar', 'Definir el objetivo', 'Concretar qué resultado queremos conseguir.'),
                    ('proyecto del hogar', 'Preparar materiales', 'Hacer inventario y conseguir lo necesario.'),
                    ('proyecto del hogar', 'Repartir responsabilidades', 'Asignar cada parte del proyecto.'),
                    ('proyecto del hogar', 'Ejecutar el trabajo', 'Completar las acciones principales.'),
                    ('proyecto del hogar', 'Revisar el resultado', 'Comprobar pendientes y dar el proyecto por terminado.')
                ),
                empty_template_boards AS (
                    SELECT b.*
                    FROM "TaskBoards" b
                    WHERE lower(trim(b."Name")) IN ('rutina diaria', 'rutina semanal', 'limpieza', 'proyecto del hogar')
                      AND NOT EXISTS (SELECT 1 FROM "Tasks" existing WHERE existing."BoardId" = b."Id")
                ),
                prepared AS (
                    SELECT b."Id" AS board_id, b."HomeId" AS home_id, b."CreatedById" AS created_by_id,
                           card.title, card.description,
                           md5(b."Id"::text || ':' || card.title) AS task_hash
                    FROM empty_template_boards b
                    JOIN template_cards card ON card.board_name = lower(trim(b."Name"))
                )
                INSERT INTO "Tasks" ("Id", "Title", "Description", "DueAt", "Priority", "Status", "AssignedUserId", "HomeId", "CreatedById", "CreatedAt", "CompletedAt", "BoardId")
                SELECT (substr(task_hash, 1, 8) || '-' || substr(task_hash, 9, 4) || '-' || substr(task_hash, 13, 4) || '-' || substr(task_hash, 17, 4) || '-' || substr(task_hash, 21, 12))::uuid,
                       title, description, NULL, 'Normal', 'Pending', NULL, home_id, created_by_id,
                       TIMESTAMPTZ '2026-12-10 16:44:38+00', NULL, board_id
                FROM prepared
                ON CONFLICT ("Id") DO NOTHING;

                WITH template_steps(board_name, task_title, step_title, position) AS (
                    VALUES
                    ('rutina diaria', 'Ventilar y hacer las camas', 'Abrir ventanas', 0),
                    ('rutina diaria', 'Ventilar y hacer las camas', 'Hacer las camas', 1),
                    ('rutina diaria', 'Ventilar y hacer las camas', 'Recoger ropa', 2),
                    ('rutina diaria', 'Recoger la cocina', 'Guardar vajilla', 0),
                    ('rutina diaria', 'Recoger la cocina', 'Limpiar encimera', 1),
                    ('rutina diaria', 'Recoger la cocina', 'Revisar basura', 2),
                    ('rutina diaria', 'Preparar el día siguiente', 'Revisar agenda', 0),
                    ('rutina diaria', 'Preparar el día siguiente', 'Preparar mochilas o bolsos', 1),
                    ('rutina diaria', 'Preparar el día siguiente', 'Dejar ropa preparada', 2),
                    ('rutina semanal', 'Preparar la lista de compra', 'Revisar faltantes', 0),
                    ('rutina semanal', 'Preparar la lista de compra', 'Añadir productos habituales', 1),
                    ('rutina semanal', 'Preparar la lista de compra', 'Comprobar cantidades', 2),
                    ('rutina semanal', 'Limpieza general', 'Baños', 0),
                    ('rutina semanal', 'Limpieza general', 'Cocina', 1),
                    ('rutina semanal', 'Limpieza general', 'Suelos', 2),
                    ('rutina semanal', 'Limpieza general', 'Polvo', 3),
                    ('limpieza', 'Limpiar la cocina', 'Encimera y fregadero', 0),
                    ('limpieza', 'Limpiar la cocina', 'Placa y electrodomésticos', 1),
                    ('limpieza', 'Limpiar la cocina', 'Suelo', 2),
                    ('limpieza', 'Limpiar los baños', 'Lavabo y espejo', 0),
                    ('limpieza', 'Limpiar los baños', 'Ducha o bañera', 1),
                    ('limpieza', 'Limpiar los baños', 'Inodoro', 2),
                    ('limpieza', 'Limpiar los baños', 'Suelo', 3),
                    ('limpieza', 'Organizar la lavandería', 'Separar ropa', 0),
                    ('limpieza', 'Organizar la lavandería', 'Poner lavadora', 1),
                    ('limpieza', 'Organizar la lavandería', 'Tender o secar', 2),
                    ('limpieza', 'Organizar la lavandería', 'Guardar ropa', 3)
                ),
                prepared AS (
                    SELECT step.*,
                           md5(b."Id"::text || ':' || step.task_title) AS task_hash,
                           md5(b."Id"::text || ':' || step.task_title || ':' || step.position::text) AS step_hash
                    FROM "TaskBoards" b
                    JOIN template_steps step ON step.board_name = lower(trim(b."Name"))
                    WHERE EXISTS (
                        SELECT 1 FROM "Tasks" task
                        WHERE task."Id" = (substr(md5(b."Id"::text || ':' || step.task_title), 1, 8) || '-' || substr(md5(b."Id"::text || ':' || step.task_title), 9, 4) || '-' || substr(md5(b."Id"::text || ':' || step.task_title), 13, 4) || '-' || substr(md5(b."Id"::text || ':' || step.task_title), 17, 4) || '-' || substr(md5(b."Id"::text || ':' || step.task_title), 21, 12))::uuid
                    )
                )
                INSERT INTO "TaskChecklistItems" ("Id", "TaskId", "Title", "IsCompleted", "Position")
                SELECT (substr(step_hash, 1, 8) || '-' || substr(step_hash, 9, 4) || '-' || substr(step_hash, 13, 4) || '-' || substr(step_hash, 17, 4) || '-' || substr(step_hash, 21, 12))::uuid,
                       (substr(task_hash, 1, 8) || '-' || substr(task_hash, 9, 4) || '-' || substr(task_hash, 13, 4) || '-' || substr(task_hash, 17, 4) || '-' || substr(task_hash, 21, 12))::uuid,
                       step_title, FALSE, position
                FROM prepared
                ON CONFLICT ("Id") DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                WITH template_cards(board_name, title) AS (
                    VALUES
                    ('rutina diaria', 'Ventilar y hacer las camas'),
                    ('rutina diaria', 'Recoger la cocina'),
                    ('rutina diaria', 'Revisar ropa y lavadoras'),
                    ('rutina diaria', 'Orden rápido de la casa'),
                    ('rutina diaria', 'Preparar el día siguiente'),
                    ('rutina semanal', 'Planificar el menú semanal'),
                    ('rutina semanal', 'Preparar la lista de compra'),
                    ('rutina semanal', 'Cambiar sábanas y toallas'),
                    ('rutina semanal', 'Limpieza general'),
                    ('rutina semanal', 'Revisar la agenda familiar'),
                    ('limpieza', 'Limpiar la cocina'),
                    ('limpieza', 'Limpiar los baños'),
                    ('limpieza', 'Aspirar y fregar suelos'),
                    ('limpieza', 'Quitar el polvo'),
                    ('limpieza', 'Organizar la lavandería'),
                    ('proyecto del hogar', 'Definir el objetivo'),
                    ('proyecto del hogar', 'Preparar materiales'),
                    ('proyecto del hogar', 'Repartir responsabilidades'),
                    ('proyecto del hogar', 'Ejecutar el trabajo'),
                    ('proyecto del hogar', 'Revisar el resultado')
                )
                DELETE FROM "Tasks" task
                USING "TaskBoards" board, template_cards card
                WHERE task."BoardId" = board."Id"
                  AND card.board_name = lower(trim(board."Name"))
                  AND task."Id" = (substr(md5(board."Id"::text || ':' || card.title), 1, 8) || '-' || substr(md5(board."Id"::text || ':' || card.title), 9, 4) || '-' || substr(md5(board."Id"::text || ':' || card.title), 13, 4) || '-' || substr(md5(board."Id"::text || ':' || card.title), 17, 4) || '-' || substr(md5(board."Id"::text || ':' || card.title), 21, 12))::uuid;
                """);
        }
    }
}
