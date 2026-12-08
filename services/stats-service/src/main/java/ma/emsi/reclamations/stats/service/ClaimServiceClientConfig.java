package ma.emsi.reclamations.stats.service;

import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.cloud.client.loadbalancer.LoadBalanced;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

/**
 * Client HTTP vers claim-service pour la resynchronisation : nom Eureka résolu par le
 * load-balancer (http://claim-service), délais courts (connexion 2 s, réponse 15 s par page).
 */
@Configuration(proxyBeanMethods = false)
public class ClaimServiceClientConfig {

    @Bean
    @LoadBalanced
    RestClient.Builder loadBalancedRestClientBuilder() {
        return RestClient.builder();
    }

    @Bean
    ResyncService.ClaimSnapshotClient claimSnapshotClient(RestClient.Builder loadBalancedRestClientBuilder,
                                                          StatsProperties properties) {
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(15));
        RestClient client = loadBalancedRestClientBuilder.clone()
                .baseUrl(properties.resync().claimServiceUrl())
                .requestFactory(factory)
                .build();
        return ResyncService.http(client);
    }
}
