-- 0612 · a document gets the name the person who filed it would call it
--
-- `person_document` has carried a KIND since 0104 and nothing a human wrote. Six kinds
-- are six drawers, not six labels: a man's file holds «شهادة السلامة العامة» and «رخصة
-- القيادة» and both are `certificate`, so a table keyed on the kind shows one word twice
-- and the reader has to open the bytes to tell which row is which. The E-2 documents tab
-- is exactly that table.
--
-- The column is NULLABLE and stays so. Every row written before today has no title, and
-- inventing one from the file name would be the server claiming a human said something.
-- Where it is null the row is still identified by the kind and the upload date it always
-- was, and the screen prints a dash rather than a guess.
--
-- NOT the file name. `stored_object.original_name` already holds what the browser sent —
-- `IMG_20260921_113044.jpg`, `scan0007.pdf` — and that is a fact about the upload. The
-- title is what a person decided to call the document, which is a different fact and the
-- one a reader is looking for. The download serves the title when there is one and falls
-- back to the original name, so a saved file is never called `scan0007.pdf` when somebody
-- had already taken the trouble to name it.

ALTER TABLE person_document ADD COLUMN title TEXT;

-- A blank title is a title nobody typed, and two spellings of «absent» is how a screen
-- ends up rendering an empty label beside a kind it could have shown instead.
ALTER TABLE person_document ADD CONSTRAINT person_document_title_not_blank
  CHECK (title IS NULL OR btrim(title) <> '');

COMMENT ON COLUMN person_document.title IS
  'What the person who filed it called it — «شهادة السلامة العامة», «جواز السفر ٢٠٣١». '
  'Nullable: rows written before 0612 have none and none is invented for them. Distinct '
  'from stored_object.original_name, '
  'which is the file name the browser sent and a fact about the upload rather than about '
  'the document.';
