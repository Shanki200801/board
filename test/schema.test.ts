import { describe, expect, it } from "vitest";
import { testEnv } from "./helpers";

describe("schema", () => {
  it("seeds 4 boards with Todo/Doing/Done", async () => {
    const db = testEnv().DB;
    const boards = await db.prepare("SELECT id FROM boards ORDER BY position").all<{ id: string }>();
    expect(boards.results.map((b) => b.id)).toEqual(["personal", "work", "irl", "ideas"]);
    const meta = await db.prepare("SELECT id, name, description FROM boards ORDER BY position").all();
    expect(meta.results).toEqual([
      { id: "personal", name: "Personal Projects", description: "Side projects, code and things I'm building for myself" },
      { id: "work", name: "Work Projects", description: "Tasks and ideas for my job" },
      { id: "irl", name: "IRL Todos", description: "Errands, chores and real-world things to do" },
      { id: "ideas", name: "Ideas", description: "Thoughts, someday-maybes and anything else (default)" },
    ]);
    for (const { id } of boards.results) {
      const cols = await db.prepare("SELECT id, name FROM columns WHERE board_id = ? ORDER BY position").bind(id).all<{ id: string; name: string }>();
      expect(cols.results.map((c) => c.name)).toEqual(["Todo", "Doing", "Done"]);
      expect(cols.results.map((c) => c.id)).toEqual([`${id}-todo`, `${id}-doing`, `${id}-done`]);
    }
  });
});
