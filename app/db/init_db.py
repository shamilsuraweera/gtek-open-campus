from sqlalchemy import text
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session


ATTENDANCE_PARTITIONS_SQL = (
    """
    CREATE TABLE IF NOT EXISTS attendance_2025 PARTITION OF attendance
        FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
    """,
    """
    CREATE TABLE IF NOT EXISTS attendance_2026 PARTITION OF attendance
        FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
    """,
    """
    CREATE TABLE IF NOT EXISTS attendance_2027 PARTITION OF attendance
        FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');
    """,
    """
    CREATE TABLE IF NOT EXISTS attendance_default PARTITION OF attendance DEFAULT;
    """,
)

MATERIALIZED_VIEWS_SQL = (
    """
    CREATE MATERIALIZED VIEW IF NOT EXISTS student_transcripts_mv AS
    SELECT
        g.student_id,
        a.course_id,
        COALESCE(
            SUM((g.score / NULLIF(a.max_score, 0)) * 100.0 * a.weight)
            / NULLIF(SUM(a.weight), 0),
            0.0
        )::double precision AS final_score
    FROM grades g
    JOIN assessments a ON g.assessment_id = a.id
    GROUP BY g.student_id, a.course_id;
    """,
    """
    CREATE UNIQUE INDEX IF NOT EXISTS ix_student_transcripts_mv_pk
        ON student_transcripts_mv (student_id, course_id);
    """,
    """
    CREATE MATERIALIZED VIEW IF NOT EXISTS attendance_rates_mv AS
    SELECT
        s.course_id,
        COUNT(DISTINCT s.id)::integer AS total_sessions,
        COUNT(att.id) FILTER (WHERE att.status = 'Present')::integer AS present_count,
        CASE
            WHEN COUNT(att.id) = 0 THEN 0.0
            ELSE (
                COUNT(att.id) FILTER (WHERE att.status = 'Present') * 100.0
                / COUNT(att.id)
            )::double precision
        END AS attendance_rate
    FROM sessions s
    LEFT JOIN attendance att ON att.session_id = s.id
    GROUP BY s.course_id;
    """,
    """
    CREATE UNIQUE INDEX IF NOT EXISTS ix_attendance_rates_mv_pk
        ON attendance_rates_mv (course_id);
    """,
    """
    CREATE MATERIALIZED VIEW IF NOT EXISTS grade_distributions_mv AS
    SELECT
        a.course_id,
        AVG((g.score / NULLIF(a.max_score, 0)) * 100.0)::double precision AS average_score,
        MAX((g.score / NULLIF(a.max_score, 0)) * 100.0)::double precision AS max_score,
        MIN((g.score / NULLIF(a.max_score, 0)) * 100.0)::double precision AS min_score
    FROM grades g
    JOIN assessments a ON g.assessment_id = a.id
    GROUP BY a.course_id;
    """,
    """
    CREATE UNIQUE INDEX IF NOT EXISTS ix_grade_distributions_mv_pk
        ON grade_distributions_mv (course_id);
    """,
)

DROP_MATERIALIZED_VIEWS_SQL = (
    "DROP MATERIALIZED VIEW IF EXISTS grade_distributions_mv;",
    "DROP MATERIALIZED VIEW IF EXISTS attendance_rates_mv;",
    "DROP MATERIALIZED VIEW IF EXISTS student_transcripts_mv;",
)

DROP_ATTENDANCE_PARTITIONS_SQL = (
    "DROP TABLE IF EXISTS attendance_default;",
    "DROP TABLE IF EXISTS attendance_2027;",
    "DROP TABLE IF EXISTS attendance_2026;",
    "DROP TABLE IF EXISTS attendance_2025;",
)


def ensure_partitions_and_views(executor: Session | Connection) -> None:
    """Create attendance partitions and reporting materialized views if missing."""
    for stmt in (*ATTENDANCE_PARTITIONS_SQL, *MATERIALIZED_VIEWS_SQL):
        executor.execute(text(stmt))


def drop_partitions_and_views(executor: Session | Connection) -> None:
    """Drop reporting materialized views and attendance partitions."""
    for stmt in (*DROP_MATERIALIZED_VIEWS_SQL, *DROP_ATTENDANCE_PARTITIONS_SQL):
        executor.execute(text(stmt))


def refresh_all_materialized_views(executor: Session | Connection) -> None:
    """Refresh all reporting and transcript materialized views."""
    for view_name in (
        "student_transcripts_mv",
        "attendance_rates_mv",
        "grade_distributions_mv",
    ):
        executor.execute(text(f"REFRESH MATERIALIZED VIEW {view_name}"))
