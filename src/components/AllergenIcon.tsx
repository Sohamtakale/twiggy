const PATHS: Record<string, string> = {
  dairy: "M9 3h6v4l2 4v10H7V11l2-4zM7 14c3-2 7 2 10 0",
  gluten: "M12 21V8M12 8c-2-1-2-4 0-6 2 2 2 5 0 6ZM12 13c-3 0-5-2-5-5 3 0 5 2 5 5ZM12 13c3 0 5-2 5-5-3 0-5 2-5 5ZM12 18c-3 0-5-2-5-5 3 0 5 2 5 5ZM12 18c3 0 5-2 5-5-3 0-5 2-5 5Z",
  soy: "M4 19C3 11 10 4 20 4c1 9-6 16-16 15ZM9 15h.01M12 12h.01M15 9h.01",
  peanut: "M8 3c4 0 5 3 5 5s1 3 3 4c4 2 3 9-2 9-4 0-5-3-6-5s-1-3-3-5C2 8 4 3 8 3ZM8 7h.01M14 17h.01M10 12h.01",
  tree_nut: "M12 3c5 4 7 8 7 11a7 7 0 0 1-14 0c0-3 2-7 7-11ZM12 7v10M9 11v5M15 11v5",
  egg: "M12 3c4 0 7 6 7 11a7 7 0 0 1-14 0C5 9 8 3 12 3ZM12 11a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  shellfish: "M19 5C10 2 4 7 4 13c0 5 4 8 8 7l3 1-1-4c-3 1-5-1-5-4 0-4 5-5 10-4zM15 7h.01M9 8l3 3M5 12l4 1M7 18l3-3M19 5l2-3M19 6l3 0",
};
export function AllergenIcon({ name }: { name: string }) {
  return <svg className="allergen-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}
