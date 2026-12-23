import type { Party } from '@shared/schemas/session';

export type PoseId = 'wave' | 'heart' | 'peace' | 'up' | 'hug' | 'cheeks' | 'silly';
export interface Pose {
  id: PoseId;
  text: string;
}
const P = (id: PoseId, text: string): Pose => ({ id, text });

/** One idea per photo. Suggestions only: the camera takes whatever the guests do. */
const POSES: Record<Party | 'event', Pose[]> = {
  classic: [P('wave', 'Say hi to the island'), P('peace', 'Peace signs up'), P('heart', 'Big heart over your head'), P('up', 'Hands up like you caught a wave'), P('cheeks', 'Hands on your cheeks'), P('silly', 'Your funniest face')],
  couple: [P('hug', 'Arms around each other'), P('heart', 'Make a big heart'), P('cheeks', 'Look at each other and smile'), P('peace', 'Matching peace signs'), P('up', 'Celebrate together'), P('silly', 'One silly photo')],
  barkada: [P('up', 'Everyone jump'), P('hug', 'Group hug, squeeze in'), P('peace', 'Peace signs up'), P('heart', 'Hearts for the barkada'), P('wave', 'Wave to your friends at home'), P('silly', 'Funny faces, go')],
  family: [P('hug', 'Get close together'), P('wave', 'Everyone wave'), P('cheeks', 'Hands on cheeks'), P('heart', 'Family hearts'), P('up', 'Hands up high'), P('silly', 'Kids choose the face')],
  event: [P('wave', 'Wave to the camera'), P('hug', 'Squeeze in close'), P('up', 'Cheers, hands up'), P('heart', 'Make a big heart'), P('peace', 'Peace signs up'), P('silly', 'Your funniest face')]
};

/** The pose idea for photo `n` (1 = first). */
export const poseFor = (party: Party | 'event', n: number): Pose => POSES[party][(n - 1) % 6]!;
