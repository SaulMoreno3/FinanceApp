import { Router, type Request, type Response } from 'express';
import { z, ZodError } from 'zod';
import { authenticateToken, type AuthRequest } from '../auth/auth.middleware';
import { goalsService, GoalError } from './goals.service';
import { goalCompleteSchema, goalSchema, goalUpdateSchema } from './goals.schema';

const router = Router();
router.use(authenticateToken);
const owner = (request: Request) => (request as AuthRequest).user!.id;
const handle = (run: (request: Request,response: Response) => Promise<unknown>) => async (request: Request,response: Response) => {
    try { await run(request,response); }
    catch (error) {
        if (error instanceof ZodError) { response.status(400).json({error:error.issues[0]?.message??'Datos inválidos.'}); return; }
        if (error instanceof GoalError) { response.status(error.status).json({error:error.message}); return; }
        console.error('Goals request failed',error instanceof Error ? error.message : 'unknown');
        response.status(500).json({error:'No se pudo completar la operación de objetivos.'});
    }
};
router.get('/',handle(async(request,response) => response.json(await goalsService.list(owner(request)))));
router.post('/',handle(async(request,response) => response.status(201).json(await goalsService.create(owner(request),goalSchema.parse(request.body)))));
router.put('/:id',handle(async(request,response) => {
    const {version,goal}=goalUpdateSchema.parse(request.body);
    response.json(await goalsService.update(owner(request),z.string().uuid().parse(request.params.id),version,goal));
}));
router.post('/:id/complete',handle(async(request,response) => {
    const {version,amount}=goalCompleteSchema.parse(request.body);
    response.json(await goalsService.complete(owner(request),z.string().uuid().parse(request.params.id),version,amount));
}));
export default router;
