-- New workspace role for people operations (shifts, roster, attendance, monitoring policy).
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'HR' AFTER 'ADMIN';
