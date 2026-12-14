-- Google account emails from Delightree Slack, for people Jira hides theirs from, so their Out of office is read.
-- Fills only an empty email, and never one someone else already has. An email set by hand stays.
UPDATE "people" SET "email" = "from_slack"."email"
FROM (VALUES
  ('Abdullah Ghani', 'abdullah@delightree.com'),
  ('Abhay Sharma', 'abhay@delightree.com'),
  ('Akash Singh', 'akash.singh@delightree.com'),
  ('Akhilesh Mourya', 'akhilesh@delightree.com'),
  ('Aman Tyagi', 'aman@delightree.com'),
  ('Divyanshu', 'divyanshu@delightree.com'),
  ('Hrishikesh Pujari', 'hrishikesh@delightree.com'),
  ('Kalpan Punamiya', 'kalpan@delightree.com'),
  ('Manish Bisht', 'manish@delightree.com'),
  ('Mayank Awasthi', 'mayank@delightree.com'),
  ('Meenakshi', 'meenakshi@delightree.com'),
  ('Muthaiyan Mani', 'muthaiyan@delightree.com'),
  ('Nanagoud', 'nanagoud@delightree.com'),
  ('Nikhil Allamsetti', 'nikhil@delightree.com'),
  ('Rahul Lanjewar', 'rahul.lanjewar@delightree.com'),
  ('Rahul Saharan', 'rahul@delightree.com'),
  ('Saikrishna Kotagiri', 'sai@delightree.com'),
  ('Shadab Anjum', 'shadab@delightree.com'),
  ('Shahid Khan', 'shahid@delightree.com'),
  ('Shashwat Mohite', 'shashwat@delightree.com'),
  ('Shikhar Seth', 'shikhar@delightree.com'),
  ('Vaibhav Pal', 'vaibhav@delightree.com')
) AS "from_slack" ("name", "email")
WHERE "people"."name" = "from_slack"."name"
  AND "people"."email" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "people" AS "other" WHERE "other"."email" = "from_slack"."email");
