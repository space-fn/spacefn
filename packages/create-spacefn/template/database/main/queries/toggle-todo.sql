-- @param id number
UPDATE todos SET done = NOT done WHERE id = :id;
