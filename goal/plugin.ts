import { plugin } from "@earendil-works/pi-roam/v1";

export const goal = plugin("crpier.goal");
export const GoalInput = goal.entry<{ step: number }>("input");
export const SET_GOAL = "set_goal";
export const GET_GOAL = "get_goal";
export const CLEAR_GOAL = "clear_goal";
export const REPORT = "crpier_goal_report";
