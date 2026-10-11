-- Build under test: b3abd7b17180082ec1988a64c944ee012d85e735
-- DB A only; the live API and app were stopped and the target is an isolated QA clone.
DROP DATABASE IF EXISTS tajwal_qa_pfr_a;
CREATE DATABASE tajwal_qa_pfr_a TEMPLATE tajwal_qa_pfr_a_after_s3_s4;
