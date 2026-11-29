import random
from datetime import datetime, timedelta, timezone
from sqlalchemy.orm import Session

from app.db.init_db import ensure_partitions_and_views, refresh_all_materialized_views
from app.db.session import SessionLocal
from app.models.user import User
from app.models.student import Student
from app.models.course import Course
from app.models.enrollment import Enrollment
from app.models.session import Session as CourseSession
from app.models.attendance import Attendance
from app.models.assessment import Assessment
from app.models.grade import Grade
from app.utils.security import get_password_hash


def _get_or_create_user(db: Session, email: str, password: str, role: str) -> User:
    user = db.query(User).filter(User.email == email).first()
    if user:
        return user
    user = User(email=email, hashed_password=get_password_hash(password), role=role)
    db.add(user)
    db.flush()
    return user


def seed():
    db = SessionLocal()
    try:
        ensure_partitions_and_views(db)
        db.commit()

        # Check if already seeded
        if (
            db.query(User).filter(User.email == "admin@gtek.edu").first()
            and db.query(Course).count() > 0
            and db.query(Student).count() > 0
        ):
            refresh_all_materialized_views(db)
            db.commit()
            print("Database already seeded!")
            return

        print("Seeding Users...")
        _get_or_create_user(db, "admin@gtek.edu", "admin123", "admin")
        teacher1 = _get_or_create_user(db, "teacher1@gtek.edu", "teacher123", "teacher")
        teacher2 = _get_or_create_user(db, "teacher2@gtek.edu", "teacher123", "teacher")
        db.commit()

        print("Seeding Students...")
        students = []
        for i in range(1, 11):
            id_num = f"STU-2026-{i:03d}"
            existing_student = db.query(Student).filter(Student.student_id_number == id_num).first()
            if existing_student:
                students.append(existing_student)
                continue

            u = _get_or_create_user(db, f"student{i}@gtek.edu", "student123", "student")
            s = Student(
                user_id=u.id,
                first_name=f"First{i}",
                last_name=f"Last{i}",
                student_id_number=id_num,
            )
            db.add(s)
            students.append(s)
        db.commit()

        print("Seeding Courses...")
        course_specs = [
            (teacher1.id, "Introduction to Python", "CS101", 30, {"lab_required": True}),
            (teacher1.id, "Data Structures", "CS201", 30, {}),
            (teacher2.id, "Calculus I", "MATH101", 30, {}),
        ]
        courses = []
        for teacher_id, title, code, capacity, metadata_obj in course_specs:
            course = db.query(Course).filter(Course.code == code).first()
            if not course:
                course = Course(
                    teacher_id=teacher_id,
                    title=title,
                    code=code,
                    capacity=capacity,
                    metadata_obj=metadata_obj,
                )
                db.add(course)
                db.flush()
            courses.append(course)
        db.commit()

        print("Seeding Enrollments...")
        if db.query(Enrollment).count() == 0:
            for s in students:
                for c in courses:
                    # 80% chance to enroll
                    if random.random() < 0.8:
                        db.add(Enrollment(student_id=s.id, course_id=c.id))
            db.commit()

        print("Seeding Sessions & Attendance...")
        now = datetime.now(timezone.utc)
        if db.query(CourseSession).count() == 0:
            for c in courses:
                sess = CourseSession(
                    course_id=c.id,
                    start_time=now - timedelta(days=1),
                    end_time=now - timedelta(days=1, hours=-2),
                    location="Room 101",
                )
                db.add(sess)
                db.flush()

                enrollments = db.query(Enrollment).filter(Enrollment.course_id == c.id).all()
                for e in enrollments:
                    status = random.choice(["Present", "Present", "Present", "Late", "Absent"])
                    db.add(Attendance(session_id=sess.id, student_id=e.student_id, status=status, date=now))
            db.commit()

        print("Seeding Assessments & Grades...")
        if db.query(Assessment).count() == 0:
            for c in courses:
                a1 = Assessment(course_id=c.id, title="Midterm Exam", max_score=100.0, weight=0.4)
                a2 = Assessment(course_id=c.id, title="Final Exam", max_score=100.0, weight=0.6)
                db.add_all([a1, a2])
                db.flush()

                enrollments = db.query(Enrollment).filter(Enrollment.course_id == c.id).all()
                for e in enrollments:
                    db.add(Grade(assessment_id=a1.id, student_id=e.student_id, score=random.uniform(60, 100), audit_log="System Seed"))
                    db.add(Grade(assessment_id=a2.id, student_id=e.student_id, score=random.uniform(50, 100), audit_log="System Seed"))
            db.commit()

        print("Refreshing Materialized Views...")
        refresh_all_materialized_views(db)
        db.commit()

        print("Database seeding completed successfully!")
        print("Login with admin@gtek.edu / admin123 to explore the Swagger UI.")

    except Exception as e:
        print(f"Error seeding database: {e}")
        db.rollback()
        raise
    finally:
        db.close()

if __name__ == "__main__":
    seed()

