-- How many issues a workspace has in each status.
-- @param workspaceId number
-- @column status string
-- @column total number
SELECT issues.status AS status, COUNT(*) AS total
FROM issues
JOIN projects ON projects.id = issues.project_id
WHERE projects.workspace_id = :workspaceId
GROUP BY issues.status;
