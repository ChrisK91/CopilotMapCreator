import { expect, it } from "vitest";
import { freezeTrip } from "../../../src/controller/exporter";
import { store } from "../../../src/model/store";
import { straightTrip } from "../../fixtures/trip";

it("an export's trip stays as it was: an edit, a route written into the path lists or a new list doesn't reach it", () => {
  const { project, routes, paths } = straightTrip([4, 6]);
  Object.assign(store, { project, routes, paths });
  const trip = freezeTrip();
  const before = JSON.stringify([trip.project, trip.paths]);
  const route = trip.routes[0];
  project.teams[0].legs[0].duration = 20;
  paths[0][1] = [[0, 0], [1, 1]]; // as routing does when an answer arrives
  store.routes[0] = null as never;
  store.paths = [];
  expect(JSON.stringify([trip.project, trip.paths])).toBe(before);
  expect(trip.routes[0]).toBe(route);
});
