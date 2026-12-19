import * as v from 'valibot';

const TaskInfoSchema = v.looseObject({
  depends: v.array(v.unknown()),
  depends_post: v.array(v.unknown()),
});

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * Whether `mise tasks info <task> --json` describes an aggregate with members:
 * tasks it runs besides its own command, which gtb's aggregates give it only
 * where the repository names its own tasks into the aggregate's categories.
 * Output it can't read, as from a task mise doesn't know, has none.
 */
export const hasMembers = (taskInfo: string): boolean => {
  const result = v.safeParse(TaskInfoSchema, parseJson(taskInfo));

  return result.success &&
    result.output.depends.length + result.output.depends_post.length > 0;
};
