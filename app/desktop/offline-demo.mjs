import {Studio} from '../core/service.mjs';
import {createOfflineEnvironment} from '../core/offline-environment.mjs';
import {MANUAL_RESOURCE_POLICY} from '../core/budget.mjs';

// Native bootstrap only. The renderer cannot construct or serialize this authority.
export async function createOfflineDemo({directory, vault, executionLock}) {
  const environment = createOfflineEnvironment();
  const studio = new Studio({
    directory,
    vault,
    executionLock,
    offlineEnvironment: environment.token,
    autoEnrollNewWithdrawals: true,
  });
  try {
    const roles = ['小鱼', '阿岚', '小满'].map(name => studio.saveRole({name, persona: '这是离线演练中的私人设定。'}));
    for (let i = 0; i < roles.length; i++) {
      await studio.saveModel({
        roleId: roles[i].id,
        baseUrl: 'https://offline.invalid/v1',
        model: 'offline-synthetic',
        authMode: 'none',
      });
      const selfId = String(55555 + i),
        id = studio.db.saveAccount({
          roleId: roles[i].id,
          name: '模拟账号 ' + selfId,
          selfId,
          wsUrl: 'ws://127.0.0.1:1',
          owners: '12345',
          replyEnabled: true,
        });
      studio.simulation.attach(id, environment.network.connect(selfId));
    }
    environment.network.createGroup('99999', ['12345', '22222', '55555', '55556', '55557']);
    const group = studio.simulation.create({
      name: '离线群聊体验',
      groupId: '99999',
      ingressSelfId: '55555',
      roleRoutes: roles.map((r, i) => ({roleId: r.id, selfId: String(55555 + i)})),
    });
    const policy = structuredClone(MANUAL_RESOURCE_POLICY);
    policy.automatic = true;
    studio.saveBudget(policy);
    studio.db.log(
      null,
      'offline-demo',
      '这是一份独立演练资料。只使用合成回应；再次启动演练会创建新资料，旧资料保留供查看。'
    );
    return {studio, environment, roles, group};
  } catch (error) {
    studio.shutdown();
    studio.db.close();
    throw error;
  }
}
